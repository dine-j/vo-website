// Mobile nav toggle
document.querySelectorAll('[data-nav-toggle]').forEach(function (btn) {
  btn.addEventListener('click', function () {
    var links = document.querySelector('.nav-links');
    links.classList.toggle('open');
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
var GATEWAY = 'https://gateway.morning-grass-4f3e.workers.dev';
var TICKET_MARGIN_MS = 30000; // refresh a ticket that expires within 30s

function formatTime(seconds) {
  if (!isFinite(seconds)) return '0:00';
  var m = Math.floor(seconds / 60);
  var s = Math.floor(seconds % 60);
  return m + ':' + (s < 10 ? '0' : '') + s;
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

  // Light deterrent against casual saving (not real protection)
  player.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  function markUnavailable() {
    wantPlay = false;
    player.classList.add('unavailable');
    playBtn.disabled = true;
    playBtn.innerHTML = '';
    if (track) track.style.display = 'none';
    if (timeEl) {
      timeEl.classList.add('coming-soon');
      timeEl.textContent = 'Coming soon';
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
          playBtn.textContent = '▶';
        }
      });
    }
  }

  function startPlayback() {
    wantPlay = true;
    playBtn.textContent = '❚❚';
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
      playBtn.textContent = '▶';
    } else {
      startPlayback();
    }
  });

  audio.addEventListener('pause', function () { wantPlay = false; playBtn.textContent = '▶'; });
  audio.addEventListener('ended', function () { wantPlay = false; playBtn.textContent = '▶'; });

  audio.addEventListener('timeupdate', function () {
    if (fill && audio.duration) {
      fill.style.width = (audio.currentTime / audio.duration * 100) + '%';
    }
    if (timeEl) {
      timeEl.textContent = formatTime(audio.duration - audio.currentTime);
    }
  });

  if (track) {
    track.addEventListener('click', function (e) {
      var rect = track.getBoundingClientRect();
      var ratio = (e.clientX - rect.left) / rect.width;
      if (audio.duration) audio.currentTime = ratio * audio.duration;
    });
  }
});
