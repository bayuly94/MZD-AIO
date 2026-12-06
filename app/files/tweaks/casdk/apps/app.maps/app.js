/**
 * Live GPS Maps (OpenStreetMap + USB Offline Cache) for Mazda Connect CASDK
 */
CustomApplicationsHandler.register('app.maps', new CustomApplication({

  require: {
    js: [],
    css: ['app.css'],
    images: {}
  },

  settings: {
    title: 'Maps',
    statusbar: true,
    statusbarIcon: true,
    statusbarTitle: 'Maps',
    hasLeftButton: false,
    hasMenuCaret: false,
    hasRightArc: false
  },

  created: function() {
    this.zoom = 18;
    this.centerLat = -6.2088;
    this.centerLon = 106.8456;
    this.gpsLat = null;
    this.gpsLon = null;
    this.heading = 0;
    this.speed = 0;
    this.followGps = true;
    this.usbMount = '/tmp/mnt/sda1';
    this.usbReady = false;
    this.autoCache = true;
    this.pendingDownloads = 0;
    this.autoTheme = true;
    this.theme = this.getAutoTheme();
    this.queuedTiles = {};
    this.activeTiles = {};
    this.ws = null;
    this.dragState = null;

    this.buildUI();
    this.applyTheme();
    this.bindEvents();
    this.initShellBridge();
    this.renderMap();

    var self = this;

    setInterval(function() {
      if (!self.autoTheme) return;
      var nextTheme = self.getAutoTheme();
      if (nextTheme !== self.theme) {
        self.theme = nextTheme;
        self.applyTheme();
        self.renderMap();
      }
    }, 60000);

    this.subscribe(VehicleData.gps.latitude, function(value) {
      var lat = parseFloat(value);
      if (!isNaN(lat) && lat !== 0) {
        self.gpsLat = lat;
        if (self.followGps) {
          self.centerLat = lat;
        }
        self.renderMap();
      }
    });

    this.subscribe(VehicleData.gps.longitude, function(value) {
      var lon = parseFloat(value);
      if (!isNaN(lon) && lon !== 0) {
        self.gpsLon = lon;
        if (self.followGps) {
          self.centerLon = lon;
        }
        self.renderMap();
      }
    });

    this.subscribe(VehicleData.gps.heading, function(value) {
      var h = parseFloat(value);
      if (!isNaN(h)) {
        self.heading = h;
        self.updateMarker();
      }
    });

    this.subscribe(VehicleData.vehicle.speed, function(value) {
      var s = parseFloat(value);
      if (!isNaN(s)) {
        self.speed = Math.round(s);
        self.updateHud();
      }
    });
  },

  focused: function() {
    this.detectUsbMount();
    this.renderMap();
  },

  initShellBridge: function() {
    var self = this;

    setInterval(function() {
      if (!self.autoTheme) return;
      var nextTheme = self.getAutoTheme();
      if (nextTheme !== self.theme) {
        self.theme = nextTheme;
        self.applyTheme();
        self.renderMap();
      }
    }, 60000);
    try {
      this.ws = new WebSocket('ws://127.0.0.1:9995/');
      this.ws.onopen = function() {
        self.detectUsbMount();
      };
      this.ws.onmessage = function(evt) {
        var line = (evt && evt.data) ? String(evt.data).replace(/^\s+|\s+$/g, '') : '';
        if (line.indexOf('USBMOUNT:') === 0) {
          var m = line.substring(9);
          if (m) {
            self.usbMount = m;
            self.usbReady = true;
            self.renderMap();
          } else {
            self.usbReady = false;
          }
          self.updateHud();
        } else if (line.indexOf('CACHED:') === 0) {
          if (self.pendingDownloads > 0) {
            self.pendingDownloads--;
          }
          self.updateHud();
        }
      };
      this.ws.onclose = function() {
        self.ws = null;
      };
    } catch (e) {
      this.ws = null;
    }
  },

  sendShell: function(cmd) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(cmd);
    }
  },

  detectUsbMount: function() {
    this.sendShell(
      'M=""; for d in /tmp/mnt/sd*; do ' +
      'if [ -d "$d" ] && mount | grep -q " $d "; then ' +
      'if [ -d "$d/maps" ]; then M="$d"; break; fi; ' +
      'if [ -z "$M" ]; then M="$d"; fi; ' +
      'fi; done; echo "USBMOUNT:$M"'
    );
  },

  getTileUrl: function(z, x, y) {
    return 'https://mt1.google.com/vt/lyrs=m&x=' + x + '&y=' + y + '&z=' + z;
  },

  SUN_ICON: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>',
  MOON_ICON: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>',
  GPS_ICON: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',

  applyTheme: function() {
    if (this.canvas) {
      this.canvas.toggleClass('maps-dark', this.theme === 'dark');
    }
    if (this.controlsEl) {
      this.controlsEl.find('.maps-theme').html(this.theme === 'dark' ? this.MOON_ICON : this.SUN_ICON);
    }
  },

  getAutoTheme: function() {
    var h = (new Date()).getHours();
    return (h >= 18 || h < 6) ? 'dark' : 'light';
  },

  toggleTheme: function() {
    this.autoTheme = false;
    this.theme = (this.theme === 'dark') ? 'light' : 'dark';
    this.applyTheme();
    this.renderMap();
  },

  cacheTileToUsb: function(z, x, y) {
    if (!this.autoCache || !this.usbReady) return;
    var theme = this.theme;
    var key = theme + '/' + z + '/' + x + '/' + y;
    if (this.queuedTiles[key]) return;
    this.queuedTiles[key] = true;
    this.pendingDownloads++;
    this.updateHud();

    var dir = this.usbMount + '/maps/' + theme + '/' + z + '/' + x;
    var file = dir + '/' + y + '.png';
    var url = this.getTileUrl(z, x, y);
    this.sendShell(
      'if [ ! -f "' + file + '" ]; then ' +
      'mkdir -p "' + dir + '" && ' +
      '(curl -fsSL --connect-timeout 4 -A "MZD-Maps/1.0" "' + url + '" -o "' + file + '.tmp" 2>/dev/null || ' +
      'wget -q -T 4 -U "MZD-Maps/1.0" "' + url + '" -O "' + file + '.tmp" 2>/dev/null) && ' +
      'mv "' + file + '.tmp" "' + file + '" || rm -f "' + file + '.tmp"; fi; echo "CACHED:' + key + '"'
    );
  },

  buildUI: function() {
    this.root = $('<div class="maps-container"></div>').appendTo(this.canvas);
    this.tileLayer = $('<div class="maps-tiles"></div>').appendTo(this.root);
    this.markerEl = $('<div class="maps-marker"><div class="maps-marker-halo"></div><div class="maps-marker-arrow"></div><div class="maps-marker-dot"></div></div>').appendTo(this.root);

    this.hudEl = $(
      '<div class="maps-hud">' +
        '<div class="maps-speed"><span class="maps-speed-val">0</span> <small>km/h</small></div>' +
        '<div class="maps-info"></div>' +
      '</div>'
    ).appendTo(this.root);

    this.controlsEl = $(
      '<div class="maps-controls">' +
        '<button type="button" class="maps-btn maps-theme" title="Toggle Day/Night"></button>' +
        '<button type="button" class="maps-btn maps-recenter" title="Center on GPS">' + this.GPS_ICON + '</button>' +
        '<div class="maps-zoom-group">' +
          '<button type="button" class="maps-btn maps-zoom-in">+</button>' +
          '<button type="button" class="maps-btn maps-zoom-out">&minus;</button>' +
        '</div>' +
      '</div>'
    ).appendTo(this.root);
  },

  bindEvents: function() {
    var self = this;

    setInterval(function() {
      if (!self.autoTheme) return;
      var nextTheme = self.getAutoTheme();
      if (nextTheme !== self.theme) {
        self.theme = nextTheme;
        self.applyTheme();
        self.renderMap();
      }
    }, 60000);

    this.controlsEl.find('.maps-zoom-in').on('click', function(e) {
      e.stopPropagation();
      self.setZoom(self.zoom + 1);
    });
    this.controlsEl.find('.maps-zoom-out').on('click', function(e) {
      e.stopPropagation();
      self.setZoom(self.zoom - 1);
    });
    this.controlsEl.find('.maps-theme').on('click', function(e) {
      e.stopPropagation();
      self.toggleTheme();
    });
    this.controlsEl.find('.maps-recenter').on('click', function(e) {
      e.stopPropagation();
      self.recenter();
    });

    this.root.on('mousedown touchstart', function(e) {
      var pt = e.originalEvent.touches ? e.originalEvent.touches[0] : e;
      self.dragState = { x: pt.pageX, y: pt.pageY };
    });

    this.root.on('mousemove touchmove', function(e) {
      if (!self.dragState) return;
      var pt = e.originalEvent.touches ? e.originalEvent.touches[0] : e;
      var dx = pt.pageX - self.dragState.x;
      var dy = pt.pageY - self.dragState.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        self.dragState.x = pt.pageX;
        self.dragState.y = pt.pageY;
        self.panByPixels(-dx, -dy);
      }
    });

    this.root.on('mouseup touchend mouseleave', function() {
      self.dragState = null;
    });
  },

  lon2tileX: function(lon, z) {
    return ((lon + 180) / 360) * Math.pow(2, z);
  },

  lat2tileY: function(lat, z) {
    var rad = lat * Math.PI / 180;
    return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * Math.pow(2, z);
  },

  tileX2lon: function(x, z) {
    return x / Math.pow(2, z) * 360 - 180;
  },

  tileY2lat: function(y, z) {
    var n = Math.PI - 2 * Math.PI * y / Math.pow(2, z);
    return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  },

  setZoom: function(z) {
    if (z < 4) z = 4;
    if (z > 18) z = 18;
    if (z !== this.zoom) {
      this.zoom = z;
      this.renderMap();
    }
  },

  panByPixels: function(dx, dy) {
    this.followGps = false;
    var cx = this.lon2tileX(this.centerLon, this.zoom) + dx / 256;
    var cy = this.lat2tileY(this.centerLat, this.zoom) + dy / 256;
    this.centerLon = this.tileX2lon(cx, this.zoom);
    this.centerLat = this.tileY2lat(cy, this.zoom);
    this.renderMap();
  },

  recenter: function() {
    this.followGps = true;
    if (this.gpsLat !== null && this.gpsLon !== null) {
      this.centerLat = this.gpsLat;
      this.centerLon = this.gpsLon;
    }
    this.renderMap();
  },

  renderMap: function() {
    if (!this.tileLayer) return;

    var self = this;

    setInterval(function() {
      if (!self.autoTheme) return;
      var nextTheme = self.getAutoTheme();
      if (nextTheme !== self.theme) {
        self.theme = nextTheme;
        self.applyTheme();
        self.renderMap();
      }
    }, 60000);
    var w = this.root.width() || 800;
    var h = this.root.height() || 416;
    var z = this.zoom;
    var maxTile = Math.pow(2, z);

    var centerTileX = this.lon2tileX(this.centerLon, z);
    var centerTileY = this.lat2tileY(this.centerLat, z);

    var baseX = Math.floor(centerTileX);
    var baseY = Math.floor(centerTileY);

    var offsetX = Math.round(w / 2 - (centerTileX - baseX) * 256);
    var offsetY = Math.round(h / 2 - (centerTileY - baseY) * 256);

    var cols = Math.ceil(w / 256) + 2;
    var rows = Math.ceil(h / 256) + 2;
    var halfC = Math.floor(cols / 2);
    var halfR = Math.floor(rows / 2);

    var needed = {};

    for (var dx = -halfC; dx <= halfC; dx++) {
      for (var dy = -halfR; dy <= halfR; dy++) {
        var tx = ((baseX + dx) % maxTile + maxTile) % maxTile;
        var ty = baseY + dy;
        if (ty < 0 || ty >= maxTile) continue;

        var px = offsetX + dx * 256;
        var py = offsetY + dy * 256;
        if (px + 256 < 0 || px > w || py + 256 < 0 || py > h) continue;

        var key = self.theme + '/' + z + '/' + tx + '/' + ty;
        needed[key] = true;

        if (self.activeTiles[key]) {
          self.activeTiles[key].css({ left: px + 'px', top: py + 'px' });
          continue;
        }

        (function(tileKey, tileZ, tileX, tileY, leftPx, topPx) {
          var remoteUrl = self.getTileUrl(tileZ, tileX, tileY);
          var img = $('<img class="maps-tile" alt="" />')
            .css({ left: leftPx + 'px', top: topPx + 'px' });

          if (self.usbReady) {
            var localUrl = 'file://' + self.usbMount + '/maps/' + self.theme + '/' + tileZ + '/' + tileX + '/' + tileY + '.png';
            img.on('error', function() {
              if (this.getAttribute('data-fallback') !== '1') {
                this.setAttribute('data-fallback', '1');
                this.src = remoteUrl;
                self.cacheTileToUsb(tileZ, tileX, tileY);
              }
            });
            img.attr('src', localUrl);
          } else {
            img.attr('src', remoteUrl);
          }

          self.activeTiles[tileKey] = img;
          self.tileLayer.append(img);
        })(key, z, tx, ty, px, py);
      }
    }

    for (var oldKey in self.activeTiles) {
      if (self.activeTiles.hasOwnProperty(oldKey) && !needed[oldKey]) {
        self.activeTiles[oldKey].remove();
        delete self.activeTiles[oldKey];
      }
    }

    this.updateMarker();
    this.updateHud();
  },

  updateMarker: function() {
    if (!this.markerEl) return;
    var w = this.root.width() || 800;
    var h = this.root.height() || 416;
    var lat = this.gpsLat !== null ? this.gpsLat : this.centerLat;
    var lon = this.gpsLon !== null ? this.gpsLon : this.centerLon;

    var cX = this.lon2tileX(this.centerLon, this.zoom);
    var cY = this.lat2tileY(this.centerLat, this.zoom);
    var mX = this.lon2tileX(lon, this.zoom);
    var mY = this.lat2tileY(lat, this.zoom);

    var px = Math.round(w / 2 + (mX - cX) * 256);
    var py = Math.round(h / 2 + (mY - cY) * 256);

    this.markerEl.css({
      left: px + 'px',
      top: py + 'px',
      transform: 'translate(-50%, -50%) rotate(' + Math.round(this.heading) + 'deg)'
    });
  },

  updateHud: function() {
    if (!this.hudEl) return;
    this.hudEl.find('.maps-speed-val').text(this.speed);
    var parts = [];
    if (this.usbReady) parts.push('USB');
    if (this.pendingDownloads > 0) parts.push('Downloading...');
    var infoEl = this.hudEl.find('.maps-info');
    if (parts.length > 0) {
      infoEl.text(parts.join(' · ')).show();
    } else {
      infoEl.text('').hide();
    }
    this.controlsEl.find('.maps-recenter').toggleClass('active', this.followGps);
  },

  onControllerEvent: function(eventId) {
    switch (eventId) {
      case 'cw':
        this.setZoom(this.zoom + 1);
        break;
      case 'ccw':
        this.setZoom(this.zoom - 1);
        break;
      case 'selectStart':
        this.recenter();
        break;
      case 'upStart':
        this.panByPixels(0, -100);
        break;
      case 'downStart':
        this.panByPixels(0, 100);
        break;
      case 'leftStart':
        this.panByPixels(-100, 0);
        break;
      case 'rightStart':
        this.panByPixels(100, 0);
        break;
    }
  }

}));
