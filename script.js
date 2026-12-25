// Marks JS as available, so CSS only hides .reveal sections when they can be revealed
document.documentElement.classList.add('js');

// Umami custom events. Safe if the tracker is missing (ad blockers, offline).
function trackEvent(name, data) {
  try {
    if (window.umami && typeof window.umami.track === 'function') window.umami.track(name, data);
  } catch (e) { /* analytics must never break the page */ }
}

// Mobile nav toggle
document.querySelectorAll('[data-nav-toggle]').forEach(function (btn) {
  btn.setAttribute('aria-expanded', 'false');
  btn.addEventListener('click', function () {
    var links = document.querySelector('.nav-links');
    var open = links.classList.toggle('open');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    trackEvent('nav-toggle', { state: open ? 'open' : 'close' });
  });
});

// Reveal-on-scroll
var revealItems = document.querySelectorAll('.reveal');
if ('IntersectionObserver' in window && revealItems.length) {
  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.15 });
  revealItems.forEach(function (el) { observer.observe(el); });
} else {
  revealItems.forEach(function (el) { el.classList.add('visible'); });
}

// Footer year
document.querySelectorAll('[data-year]').forEach(function (el) {
  el.textContent = new Date().getFullYear();
});

// Custom audio players
// Audio files are not linked directly. Each <audio data-track="id"> asks the
// gateway worker for a short-lived signed URL, then plays that URL.
// UI strings (page language follows <html lang>)
var STR = document.documentElement.lang === 'fr'
  ? { soon: 'Bientôt disponible', seek: 'Position de lecture' }
  : { soon: 'Coming soon', seek: 'Seek' };

var GATEWAY = 'https://gateway.morning-grass-4f3e.workers.dev';
var TICKET_MARGIN_MS = 30000; // refresh a ticket that expires within 30s

function formatTime(seconds) {
  // Durations read as '44s' or '1m27' (not clock-style, which looks like a time of day)
  if (!isFinite(seconds)) return '0s';
  var total = Math.max(0, Math.floor(seconds));
  var m = Math.floor(total / 60);
  var s = total % 60;
  if (m === 0) return s + 's';
  return m + 'm' + (s < 10 ? '0' : '') + s;
}

function ticketExpiryMs(url) {
  var m = /[?&]exp=(\d+)/.exec(url);
  return m ? Number(m[1]) * 1000 : 0;
}

document.querySelectorAll('.player').forEach(function (player) {
  var audio = player.querySelector('audio');
  var playBtn = player.querySelector('.play-btn');
  var track = player.querySelector('.track');
  var fill = player.querySelector('.fill');
  var timeEl = player.querySelector('.time');
  if (!audio || !playBtn) return;

  var trackId = audio.getAttribute('data-track');
  var ticketUrl = null;   // current signed URL
  var pending = null;     // in-flight ticket request
  var wantPlay = false;   // does the listener want it playing?
  var retried = false;    // one automatic ticket refresh per failure

  // One place keeps the button icon and its pressed state in sync
  function setPlaying(on) {
    playBtn.textContent = on ? '❚❚' : '▶';
    playBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  setPlaying(false);

  // Light deterrent against casual saving (not real protection)
  player.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  function markUnavailable() {
    wantPlay = false;
    player.classList.add('unavailable');
    playBtn.disabled = true;
    playBtn.removeAttribute('aria-pressed');
    playBtn.innerHTML = '';
    if (track) track.style.display = 'none';
    if (timeEl) {
      timeEl.classList.add('coming-soon');
      timeEl.textContent = STR.soon;
    }
  }

  function getTicket(force) {
    if (!force && ticketUrl && ticketExpiryMs(ticketUrl) - Date.now() > TICKET_MARGIN_MS) {
      return Promise.resolve(ticketUrl);
    }
    if (pending) return pending;
    pending = fetch(GATEWAY + '/token?track=' + encodeURIComponent(trackId))
      .then(function (res) {
        if (!res.ok) throw new Error('token ' + res.status);
        return res.json();
      })
      .then(function (data) {
        ticketUrl = data.url;
        pending = null;
        return ticketUrl;
      }, function (err) {
        pending = null;
        throw err;
      });
    return pending;
  }

  function setSource(url, resumeAt) {
    audio.src = url;
    if (resumeAt > 0) {
      audio.addEventListener('loadedmetadata', function onMeta() {
        audio.removeEventListener('loadedmetadata', onMeta);
        audio.currentTime = resumeAt;
      });
    }
  }

  function tryPlay() {
    var p = audio.play();
    if (p && p.catch) {
      p.catch(function (err) {
        // Browser refused to start playback (e.g. no user gesture)
        if (err && err.name === 'NotAllowedError') {
          wantPlay = false;
          setPlaying(false);
        }
      });
    }
  }

  function startPlayback() {
    wantPlay = true;
    setPlaying(true);
    getTicket(false).then(function (url) {
      if (!wantPlay) return; // listener paused while the ticket was loading
      if (audio.getAttribute('src') !== url) setSource(url, audio.currentTime);
      tryPlay();
    }, markUnavailable);
  }

  // Warm up the ticket before the click (Safari dislikes slow async play)
  function prefetch() { getTicket(false).catch(function () {}); }
  playBtn.addEventListener('pointerenter', prefetch);
  playBtn.addEventListener('touchstart', prefetch, { passive: true });
  playBtn.addEventListener('focus', prefetch);

  // Ticket expired mid-listen (e.g. seeking after 10 minutes), or gateway hiccup:
  // get a fresh ticket once and carry on from the same position.
  audio.addEventListener('error', function () {
    if (!audio.getAttribute('src')) return;
    if (retried) { markUnavailable(); return; }
    retried = true;
    var resumeAt = audio.currentTime || 0;
    var shouldPlay = wantPlay;
    getTicket(true).then(function (url) {
      setSource(url, resumeAt);
      if (shouldPlay) tryPlay();
    }, markUnavailable);
  });
  audio.addEventListener('playing', function () { retried = false; });

  playBtn.addEventListener('click', function () {
    document.querySelectorAll('.player audio').forEach(function (other) {
      if (other !== audio) other.pause();
    });
    if (wantPlay) {
      wantPlay = false;
      audio.pause();
      setPlaying(false);
    } else {
      startPlayback();
    }
  });

  // Analytics: fired from the audio element itself so every start/stop is
  // captured (button, another player taking over, end of track).
  // 'listened' = wall-clock seconds since this play started; 'position' = where it stopped.
  var playedAt = null;
  audio.addEventListener('play', function () {
    if (playedAt !== null) return;
    playedAt = Date.now();
    trackEvent('audio-play', { track: trackId, position: Math.round(audio.currentTime || 0) });
  });
  audio.addEventListener('pause', function () {
    if (playedAt === null) return;
    var listened = Math.round((Date.now() - playedAt) / 1000);
    playedAt = null;
    trackEvent('audio-pause', {
      track: trackId,
      position: Math.round(audio.currentTime || 0),
      listened: listened,
      completed: audio.ended
    });
  });

  audio.addEventListener('pause', function () { wantPlay = false; setPlaying(false); });
  audio.addEventListener('ended', function () { wantPlay = false; setPlaying(false); });

  audio.addEventListener('timeupdate', function () {
    if (fill && audio.duration) {
      var pct = audio.currentTime / audio.duration * 100;
      fill.style.width = pct + '%';
      if (track) track.setAttribute('aria-valuenow', Math.round(pct));
    }
    if (timeEl) {
      timeEl.textContent = formatTime(audio.duration - audio.currentTime);
    }
  });

  if (track) {
    // Make the seek bar usable by keyboard and screen readers
    track.setAttribute('role', 'slider');
    track.setAttribute('tabindex', '0');
    track.setAttribute('aria-label', STR.seek);
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', '0');
    track.addEventListener('keydown', function (e) {
      if (!audio.duration) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
        audio.currentTime = Math.min(audio.duration, audio.currentTime + 5);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
        audio.currentTime = Math.max(0, audio.currentTime - 5);
      } else {
        return;
      }
      e.preventDefault();
    });
    track.addEventListener('click', function (e) {
      var rect = track.getBoundingClientRect();
      var ratio = (e.clientX - rect.left) / rect.width;
      if (audio.duration) audio.currentTime = ratio * audio.duration;
    });
  }
});
