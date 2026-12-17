/* Makes photos smaller in the browser before they are uploaded (faster upload on a slow
   connection, faster pages for visitors). Large JPG/PNG/WEBP photos are scaled down to at
   most 1600 pixels on the longest side and saved as WEBP. Small files, GIFs and anything
   that can not be converted are uploaded exactly as they are. */
(function () {
  var MAX_SIDE = 1600, QUALITY = 0.82, MIN_BYTES = 250 * 1024;
  var TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  function fmt(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }

  function load(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return createImageBitmap(file); });
    }
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('load')); };
      img.src = url;
    });
  }

  function shrink(file) {
    return load(file).then(function (img) {
      var w = img.width, h = img.height, scale = Math.min(1, MAX_SIDE / Math.max(w, h));
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      if (img.close) img.close();
      return new Promise(function (resolve) { canvas.toBlob(resolve, 'image/webp', QUALITY); });
    }).then(function (blob) {
      if (!blob || blob.type !== 'image/webp' || blob.size >= file.size) return null;
      var base = (file.name || 'photo').replace(/\.[^.]+$/, '') || 'photo';
      return new File([blob], base + '.webp', { type: 'image/webp', lastModified: Date.now() });
    });
  }

  function note(input, text, bad) {
    var host = input.closest('.dz') || input.parentNode;
    var el = host.parentNode.querySelector('.img-opt-note[data-for="' + (input.name || '') + '"]');
    if (!el) {
      el = document.createElement('div'); el.className = 'img-opt-note'; el.setAttribute('data-for', input.name || '');
      host.parentNode.insertBefore(el, host.nextSibling);
    }
    el.textContent = text || ''; el.className = 'img-opt-note' + (bad ? ' bad' : ''); el.hidden = !text;
  }

  function lock(form, on) {
    if (!form) return;
    Array.prototype.forEach.call(form.querySelectorAll('button[type="submit"], input[type="submit"]'), function (b) { b.disabled = on; });
  }

  document.addEventListener('change', function (e) {
    var input = e.target;
    if (!input || !input.matches || !input.matches('input[type="file"]')) return;
    if ((input.getAttribute('accept') || '').indexOf('image') === -1) return;
    if (input.__optimised) { input.__optimised = false; return; }          // our own second event: let the page react
    var file = input.files && input.files[0];
    if (!file || TYPES.indexOf(file.type) === -1 || file.size < MIN_BYTES) { note(input, ''); return; }

    e.stopImmediatePropagation();                                            // wait until the photo is smaller
    note(input, 'Making the photo smaller…');
    lock(input.form, true);
    shrink(file).then(function (small) {
      if (small && window.DataTransfer) {
        var dt = new DataTransfer(); dt.items.add(small); input.files = dt.files;
        note(input, 'Photo made smaller: ' + fmt(file.size) + ' \u2192 ' + fmt(small.size));
      } else { note(input, ''); }
    }).catch(function () { note(input, ''); }).then(function () {
      lock(input.form, false);
      input.__optimised = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }, true);
})();
