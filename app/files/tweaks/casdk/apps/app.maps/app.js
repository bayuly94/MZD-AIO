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
    statusbarIcon: false,
    statusbarTitle: '',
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
    this.destLat = null;
    this.destLon = null;
    this.heading = 0;
    this.targetHeading = 0;
    this.speed = 0;
    this.followGps = true;
    this.autoZoom = true;
    this.autoLaunched = false;
    this.lastAutoZoomTs = 0;
    this.lastRerouteTs = 0;
    this.routeCoords = null;
    this.routeDistMeters = 0;
    this.routeDurSec = 0;
    this.routeMode = false;
    this.navActive = false;
    this.isSleeping = false;
    this.animRunning = false;
    this.routeCleared = true;
    this.lastHudKey = '';
    this.usbMount = '/tmp/mnt/sda1';
    this.usbReady = false;
    this.autoCache = true;
    this.pendingDownloads = 0;
    this.batchQueue = [];
    this.batchTotal = 0;
    this.batchDone = 0;
    this.batchRunning = false;
    this.selectedArea = null;
    this.selectedZRange = [12, 15];
    this.selectedRadiusKm = 5;
    this.searchHistory = this.loadSearchHistory();
    this.offlinePlaces = this.PRESETS.slice(0);
    this.autoTheme = true;
    this.headingUp = true;
    this.manualAngle = null;
    this.theme = this.getAutoTheme();
    this.queuedTiles = {};
    this.activeTiles = {};
    this.anchorX = null;
    this.anchorY = null;
    this.anchorZ = null;
    this.anchorTheme = null;
    this.ws = null;
    this.dragState = null;
    this.pinchDist = null;
    this.holdTimer = null;
    this.lastTapTime = 0;
    this.lastTapPos = null;

    this.buildUI();
    this.restoreLastRoute();
    this.applyTheme();
    this.applyViewMode();
    this.bindEvents();
    this.initShellBridge();
    this.renderMap();
    this.startAnimLoop();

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
        if (self.gpsLat === null) {
          self.centerLat = lat;
        }
        self.gpsLat = lat;
      }
    });

    this.subscribe(VehicleData.gps.longitude, function(value) {
      var lon = parseFloat(value);
      if (!isNaN(lon) && lon !== 0) {
        if (self.gpsLon === null) {
          self.centerLon = lon;
        }
        self.gpsLon = lon;
        self.checkReroute();
      }
    });

    this.subscribe(VehicleData.gps.heading, function(value) {
      var h = parseFloat(value);
      if (!isNaN(h)) {
        self.targetHeading = h;
      }
    });

    this.subscribe(VehicleData.vehicle.speed, function(value) {
      var s = parseFloat(value);
      if (!isNaN(s)) {
        self.speed = Math.round(s);
        if (!self.autoLaunched && self.speed > 5 && typeof framework !== 'undefined' && framework.getCurrentApp) {
          var curApp = framework.getCurrentApp() || '';
          if (curApp !== '_androidauto' && curApp !== 'androidauto' && curApp !== 'carplay' && curApp !== 'backupcamera' && curApp !== 'app.maps') {
            self.autoLaunched = true;
            try {
              framework.sendEventToMmui('system', 'app_maps', {}, false);
            } catch (e) {}
          }
        }
        if (self.autoZoom && self.followGps) {
          var nowTs = (new Date()).getTime();
          if (nowTs - self.lastAutoZoomTs > 8000) {
            var targetZ = self.zoom;
            if (self.speed > 60) targetZ = 15;
            else if (self.speed >= 30) targetZ = 16;
            else if (self.speed > 5) targetZ = 17;
            if (targetZ !== self.zoom) {
              self.lastAutoZoomTs = nowTs;
              self.zoom = targetZ;
              self.renderMap();
            }
          }
        }
        self.updateHud();
      }
    });
  },

  startAnimLoop: function() {
    if (this.animRunning || this.isSleeping) return;
    this.animRunning = true;
    var self = this;
    var raf = window.requestAnimationFrame || function(fn) { return setTimeout(fn, 33); };
    var lastTs = (new Date()).getTime();
    var lastDraw = 0;
    function tick() {
      if (self.isSleeping) {
        self.animRunning = false;
        return;
      }
      var now = (new Date()).getTime();
      var dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;
      var k = 1 - Math.exp(-3.5 * dt);
      var changed = false;
      if (self.followGps && self.gpsLat !== null && self.gpsLon !== null) {
        var dLat = self.gpsLat - self.centerLat;
        var dLon = self.gpsLon - self.centerLon;
        if (Math.abs(dLat) > 1e-8 || Math.abs(dLon) > 1e-8) {
          self.centerLat += dLat * k;
          self.centerLon += dLon * k;
          changed = true;
        }
      }
      var dHead = ((self.targetHeading - self.heading + 540) % 360) - 180;
      if (Math.abs(dHead) > 0.02) {
        self.heading = (self.heading + dHead * k + 360) % 360;
        changed = true;
      }
      if (changed && (now - lastDraw) >= 32) {
        lastDraw = now;
        self.renderMap(true);
      }
      raf(tick);
    }
    raf(tick);
  },

  focused: function() {
    $('#SbStatusBar, .StatusBarCtrl').css('background', 'transparent');
    this.isSleeping = false;
    this.startAnimLoop();
    if (this.followGps && this.gpsLat !== null && this.gpsLon !== null) {
      this.centerLat = this.gpsLat;
      this.centerLon = this.gpsLon;
    } else if (this.gpsLat === null && typeof framework === 'undefined' && navigator.geolocation) {
      var self = this;
      navigator.geolocation.getCurrentPosition(function(pos) {
        if (self.gpsLat === null && pos && pos.coords) {
          self.gpsLat = pos.coords.latitude;
          self.gpsLon = pos.coords.longitude;
          if (self.followGps) {
            self.centerLat = self.gpsLat;
            self.centerLon = self.gpsLon;
          }
          self.renderMap();
        }
      });
    }
    this.detectUsbMount();
    this.renderMap();
  },

  sleeping: function() {
    this.isSleeping = true;
    $('#SbStatusBar, .StatusBarCtrl').css('background', '');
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
            self.loadOfflinePlaces();
            self.renderMap();
          } else {
            self.usbReady = false;
          }
          self.updateHud();
        } else if (line.indexOf('CACHED:') === 0) {
          if (self.pendingDownloads > 0) {
            self.pendingDownloads--;
          }
          if (self.batchRunning) {
            self.batchDone++;
            self.updateBatchProgress();
            self.pumpBatchQueue();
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
  SEARCH_ICON: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></svg>',
  DL_ICON: '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
  ROTATE_ICON: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 3 16 12 12 10 8 12 12 3"/><polygon points="12 21 16 12 12 14 8 12 12 21" opacity="0.4"/></svg>',

  PRESETS: [
    { name: 'Jabodetabek', lat: -6.25, lon: 106.85, bbox: [-6.7, -5.95, 106.4, 107.25], z: [12, 15] },
    { name: 'Jakarta', lat: -6.2088, lon: 106.8456, bbox: [-6.37, -6.08, 106.68, 106.98], z: [12, 15] },
    { name: 'Bogor', lat: -6.5971, lon: 106.8060, bbox: [-6.68, -6.51, 106.72, 106.88], z: [12, 15] },
    { name: 'Depok', lat: -6.4025, lon: 106.7942, bbox: [-6.47, -6.32, 106.72, 106.89], z: [12, 15] },
    { name: 'Tangerang', lat: -6.1783, lon: 106.6319, bbox: [-6.27, -6.10, 106.54, 106.74], z: [12, 15] },
    { name: 'Bekasi', lat: -6.2383, lon: 106.9756, bbox: [-6.35, -6.14, 106.89, 107.07], z: [12, 15] },
    { name: 'Bandung', lat: -6.9175, lon: 107.6191, bbox: [-7.05, -6.8, 107.45, 107.75], z: [12, 15] },
    { name: 'Cirebon', lat: -6.7320, lon: 108.5523, bbox: [-6.80, -6.68, 108.50, 108.60], z: [12, 15] },
    { name: 'Semarang', lat: -6.9667, lon: 110.4167, bbox: [-7.08, -6.92, 110.30, 110.52], z: [12, 15] },
    { name: 'Solo / Surakarta', lat: -7.5755, lon: 110.8243, bbox: [-7.62, -7.52, 110.76, 110.88], z: [12, 15] },
    { name: 'Yogyakarta', lat: -7.7956, lon: 110.3695, bbox: [-7.95, -7.68, 110.22, 110.52], z: [12, 15] },
    { name: 'Malang', lat: -7.9666, lon: 112.6326, bbox: [-8.04, -7.90, 112.56, 112.70], z: [12, 15] },
    { name: 'Surabaya', lat: -7.2575, lon: 112.7521, bbox: [-7.4, -7.15, 112.6, 112.88], z: [12, 15] },
    { name: 'Denpasar / Bali', lat: -8.6705, lon: 115.2126, bbox: [-8.85, -8.06, 114.43, 115.71], z: [10, 14] }
  ],

  loadSearchHistory: function() {
    try {
      if (window.localStorage) {
        var raw = localStorage.getItem('maps.searchHistory');
        if (raw) {
          var arr = JSON.parse(raw);
          if (arr && arr.length) return arr;
        }
      }
    } catch (e) {}
    return [];
  },

  saveSearchHistory: function(area) {
    if (!area || !area.name) return;
    var list = [];
    for (var i = 0; i < this.searchHistory.length; i++) {
      if (this.searchHistory[i].name !== area.name) {
        list.push(this.searchHistory[i]);
      }
    }
    list.unshift(area);
    if (list.length > 8) list = list.slice(0, 8);
    this.searchHistory = list;
    try {
      if (window.localStorage) {
        localStorage.setItem('maps.searchHistory', JSON.stringify(list));
      }
    } catch (e) {}
  },

  removeSearchHistory: function(idx) {
    this.searchHistory.splice(idx, 1);
    try {
      if (window.localStorage) {
        localStorage.setItem('maps.searchHistory', JSON.stringify(this.searchHistory));
      }
    } catch (e) {}
    this.renderSearchHistory();
  },

  renderSearchHistory: function() {
    var self = this;
    var resEl = this.searchPanel.find('.maps-results');
    resEl.empty();
    for (var i = 0; i < this.searchHistory.length; i++) {
      (function(idx, area) {
        var row = $('<div class="maps-result-item"></div>');
        $('<span class="maps-result-text"></span>')
          .text(area.name)
          .appendTo(row);
        $('<button type="button" class="maps-history-del" title="Hapus">&times;</button>')
          .on('click', function(e) {
            e.stopPropagation();
            self.removeSearchHistory(idx);
          })
          .appendTo(row);
        row.on('click', function() {
          self.selectOfflineArea(area);
        });
        resEl.append(row);
      })(i, this.searchHistory[i]);
    }
  },

  loadOfflinePlaces: function() {
    var self = this;
    if (!this.usbReady) return;
    $.ajax({
      url: 'file://' + this.usbMount + '/maps/places.json',
      dataType: 'json',
      success: function(list) {
        if (list && list.length) {
          self.mergeOfflinePlaces(list);
        }
      }
    });
  },

  mergeOfflinePlaces: function(list) {
    var seen = {};
    var merged = [];
    var all = (this.offlinePlaces || []).concat(list || []);
    for (var i = 0; i < all.length; i++) {
      var p = all[i];
      if (!p || !p.name) continue;
      var k = p.name.toLowerCase();
      if (!seen[k]) {
        seen[k] = true;
        merged.push(p);
      }
    }
    this.offlinePlaces = merged;
  },

  saveOfflinePlaceToUsb: function(place) {
    this.mergeOfflinePlaces([place]);
    if (!this.usbReady) return;
    var jsonStr = JSON.stringify(this.offlinePlaces);
    var b64 = '';
    try {
      b64 = btoa(unescape(encodeURIComponent(jsonStr)));
    } catch (e) {
      return;
    }
    var dir = this.usbMount + '/maps';
    this.sendShell('mkdir -p "' + dir + '" && echo "' + b64 + '" | base64 -d > "' + dir + '/places.json" 2>/dev/null || true');
  },

  applyTheme: function() {
    if (this.canvas) {
      this.canvas.toggleClass('maps-dark', this.theme === 'dark');
    }
    if (this.controlsEl) {
      this.controlsEl.find('.maps-theme').html(this.theme === 'dark' ? this.MOON_ICON : this.SUN_ICON);
    }
  },

  applyViewMode: function() {
    if (this.controlsEl) {
      this.controlsEl.find('.maps-rotate').toggleClass('active', this.headingUp);
    }
    this.updateViewTransform();
  },

  toggleHeadingUp: function() {
    if (this.manualAngle !== null) {
      this.manualAngle = null;
      this.headingUp = true;
    } else {
      this.headingUp = !this.headingUp;
    }
    this.applyViewMode();
    this.renderMap();
  },

  rotateBy: function(deltaDeg) {
    var base = this.getCurrentRotation();
    this.manualAngle = base + deltaDeg;
    this.headingUp = false;
    this.applyViewMode();
    this.renderMap();
  },

  getCurrentRotation: function() {
    if (this.manualAngle !== null) return this.manualAngle;
    return this.headingUp ? -this.heading : 0;
  },

  updateViewTransform: function() {
    if (!this.tileLayer) return;
    var w = this.root.width() || 800;
    var h = this.root.height() || 480;
    var z = this.zoom;
    var centerTileX = this.lon2tileX(this.centerLon, z);
    var centerTileY = this.lat2tileY(this.centerLat, z);
    var ax = (this.anchorX !== null) ? this.anchorX : Math.floor(centerTileX);
    var ay = (this.anchorY !== null) ? this.anchorY : Math.floor(centerTileY);
    var shiftX = (-(centerTileX - ax) * 256).toFixed(2);
    var shiftY = (-(centerTileY - ay) * 256).toFixed(2);
    var rot = this.getCurrentRotation();
    var scaleFactor = (rot !== 0) ? 1.25 : 1;
    var rotStr = rot.toFixed(2);
    this.tileLayer.css(
      'transform',
      'rotate(' + rotStr + 'deg) scale(' + scaleFactor + ') translate(' + shiftX + 'px, ' + shiftY + 'px)'
    );
    if (this.controlsEl) {
      this.controlsEl.find('.maps-rotate svg').css('transform', 'rotate(' + rotStr + 'deg)');
    }
    this.updateMarker(w, h, centerTileX, centerTileY);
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
    var key = z + '/' + x + '/' + y;
    if (this.queuedTilesCount === undefined) this.queuedTilesCount = 0;
    if (this.queuedTilesCount > 1500) {
      this.queuedTiles = {};
      this.queuedTilesCount = 0;
    }
    if (this.queuedTiles[key]) return;
    this.queuedTiles[key] = true;
    this.queuedTilesCount++;
    this.pendingDownloads++;
    this.updateHud();

    var dir = this.usbMount + '/maps/tiles/' + z + '/' + x;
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
    this.routeCanvas = $('<canvas class="maps-route-canvas" width="800" height="480"></canvas>').appendTo(this.root);
    this.markerEl = $('<div class="maps-marker"><div class="maps-marker-halo"></div><div class="maps-marker-arrow"></div><div class="maps-marker-dot"></div></div>').appendTo(this.root);
    this.destEl = $(
      '<div class="maps-dest-marker">' +
        '<svg viewBox="0 0 36 48" width="34" height="44">' +
          '<path d="M18 2 C9.2 2 2 9.2 2 18 C2 29.5 18 46 18 46 C18 46 34 29.5 34 18 C34 9.2 26.8 2 18 2 Z" fill="#ea4335" stroke="#ffffff" stroke-width="2.5"/>' +
          '<circle cx="18" cy="18" r="6" fill="#ffffff"/>' +
        '</svg>' +
      '</div>'
    ).appendTo(this.root);

    this.hudEl = $(
      '<div class="maps-hud">' +
        '<div class="maps-speed"><span class="maps-speed-val">0</span> <small>km/h</small></div>' +
        '<div class="maps-info"></div>' +
      '</div>'
    ).appendTo(this.root);

    this.navBtn = $(
      '<button type="button" class="maps-nav-btn">&#9654; Start</button>'
    ).appendTo(this.root);

    this.controlsEl = $(
      '<div class="maps-controls">' +
        '<div class="maps-rotate-group">' +
          '<button type="button" class="maps-btn maps-rot-left" title="Rotate Left">&#8634;</button>' +
          '<button type="button" class="maps-btn maps-rot-right" title="Rotate Right">&#8635;</button>' +
        '</div>' +
        '<button type="button" class="maps-btn maps-rotate" title="Toggle Heading-Up / North-Up">' + this.ROTATE_ICON + '</button>' +
        '<button type="button" class="maps-btn maps-theme" title="Toggle Day/Night"></button>' +
        '<button type="button" class="maps-btn maps-recenter" title="Center on GPS">' + this.GPS_ICON + '</button>' +
        '<div class="maps-zoom-group">' +
          '<button type="button" class="maps-btn maps-zoom-in">+</button>' +
          '<button type="button" class="maps-btn maps-zoom-out">&minus;</button>' +
        '</div>' +
      '</div>'
    ).appendTo(this.root);

    this.searchFab = $(
      '<button type="button" class="maps-btn maps-search-fab" title="Search & Offline Maps">' + this.SEARCH_ICON + '</button>'
    ).appendTo(this.root);

    this.dlFab = $(
      '<button type="button" class="maps-btn maps-dl-fab" title="Download Area Offline">' + this.DL_ICON + '</button>'
    ).appendTo(this.root);

    this.dlModal = $(
      '<div class="maps-dl-modal">' +
        '<div class="maps-dl-modal-head">' +
          '<span>Download Peta Offline</span>' +
          '<button type="button" class="maps-panel-btn secondary maps-dl-close">&times;</button>' +
        '</div>' +
        '<div class="maps-dl-label">Pilih Radius dari Pusat Peta:</div>' +
        '<div class="maps-zoom-pills maps-radius-pills">' +
          '<button type="button" class="maps-zoom-pill" data-r="route">Rute</button>' +
          '<button type="button" class="maps-zoom-pill" data-r="2">2 km</button>' +
          '<button type="button" class="maps-zoom-pill active" data-r="5">5 km</button>' +
          '<button type="button" class="maps-zoom-pill" data-r="15">15 km</button>' +
          '<button type="button" class="maps-zoom-pill" data-r="30">30 km</button>' +
        '</div>' +
        '<div class="maps-dl-label">Pilih Detail Zoom:</div>' +
        '<div class="maps-zoom-pills maps-modal-zoom-pills">' +
          '<button type="button" class="maps-zoom-pill active" data-z="12,15">Z12-15</button>' +
          '<button type="button" class="maps-zoom-pill" data-z="14,16">Z14-16</button>' +
          '<button type="button" class="maps-zoom-pill" data-z="16,18">Z16-18</button>' +
        '</div>' +
        '<div class="maps-dl-meta"></div>' +
        '<div class="maps-progress-wrap"><div class="maps-progress-bar"></div></div>' +
        '<div class="maps-dl-actions">' +
          '<button type="button" class="maps-panel-btn maps-modal-start" style="flex:1">Download ke USB</button>' +
        '</div>' +
      '</div>'
    ).appendTo(this.root);

    var presetHtml = '';
    for (var i = 0; i < Math.min(4, this.PRESETS.length); i++) {
      presetHtml += '<button type="button" class="maps-chip" data-idx="' + i + '">' + this.PRESETS[i].name + '</button>';
    }

    this.searchPanel = $(
      '<div class="maps-search-panel">' +
        '<div class="maps-search-bar">' +
          '<input type="text" class="maps-search-input" placeholder="Cari kota atau alamat..." />' +
          '<button type="button" class="maps-panel-btn maps-do-search">Cari</button>' +
          '<button type="button" class="maps-panel-btn secondary maps-close-search">&times;</button>' +
        '</div>' +
        '<div class="maps-presets">' + presetHtml + '</div>' +
        '<div class="maps-results"></div>' +
        '<div class="maps-dl-box">' +
          '<div class="maps-dl-title"></div>' +
          '<div class="maps-zoom-pills">' +
            '<button type="button" class="maps-zoom-pill" data-z="8,12">Pulau (Z8-12)</button>' +
            '<button type="button" class="maps-zoom-pill active" data-z="12,15">Kota (Z12-15)</button>' +
            '<button type="button" class="maps-zoom-pill" data-z="14,16">Detail (Z14-16)</button>' +
            '<button type="button" class="maps-zoom-pill" data-z="16,18">Z16-18</button>' +
          '</div>' +
          '<div class="maps-dl-meta"></div>' +
          '<div class="maps-progress-wrap"><div class="maps-progress-bar"></div></div>' +
          '<button type="button" class="maps-panel-btn maps-start-dl">Download ke USB</button>' +
        '</div>' +
      '</div>'
    ).appendTo(this.root);
  },

  searchLocation: function(query) {
    var self = this;
    var q = (query || '').replace(/^\s+|\s+$/g, '');
    if (!q) return;
    var qLower = q.toLowerCase();
    var resEl = this.searchPanel.find('.maps-results');
    resEl.empty();

    var localMatches = [];
    for (var i = 0; i < this.offlinePlaces.length; i++) {
      var p = this.offlinePlaces[i];
      if (p.name.toLowerCase().indexOf(qLower) !== -1) {
        localMatches.push(p);
      }
    }

    for (var j = 0; j < localMatches.length; j++) {
      (function(area) {
        $('<div class="maps-result-item"></div>')
          .text('[Offline] ' + area.name)
          .on('click', function() {
            self.selectOfflineArea(area);
          })
          .appendTo(resEl);
      })(localMatches[j]);
    }

    var onlineStatus = $('<div class="maps-result-item">Mencari online "' + q + '"...</div>').appendTo(resEl);

    $.ajax({
      url: 'https://nominatim.openstreetmap.org/search',
      data: { format: 'json', limit: 5, q: q },
      dataType: 'json',
      timeout: 6000,
      success: function(list) {
        onlineStatus.remove();
        if (!list || !list.length) {
          if (!localMatches.length) {
            resEl.html('<div class="maps-result-item">Lokasi tidak ditemukan.</div>');
          }
          return;
        }
        for (var k = 0; k < list.length; k++) {
          (function(item) {
            var bb = item.boundingbox || [];
            var area = {
              name: item.display_name,
              lat: parseFloat(item.lat),
              lon: parseFloat(item.lon),
              bbox: [parseFloat(bb[0]), parseFloat(bb[1]), parseFloat(bb[2]), parseFloat(bb[3])],
              z: [12, 15]
            };
            $('<div class="maps-result-item"></div>')
              .text(item.display_name)
              .on('click', function() {
                self.saveOfflinePlaceToUsb(area);
                self.selectOfflineArea(area);
              })
              .appendTo(resEl);
          })(list[k]);
        }
      },
      error: function() {
        if (localMatches.length) {
          onlineStatus.remove();
        } else {
          onlineStatus.text('Offline: tidak ada di daftar tersimpan.');
        }
      }
    });
  },

  restoreLastRoute: function() {
    try {
      if (!window.localStorage) return;
      var raw = localStorage.getItem('maps.lastRoute');
      if (!raw) return;
      var data = JSON.parse(raw);
      if (data && data.coords && data.coords.length) {
        this.routeCoords = data.coords;
        this.routeDistMeters = data.dist || 0;
        this.routeDurSec = data.dur || 0;
        this.destLat = data.destLat;
        this.destLon = data.destLon;
      }
    } catch (e) {}
  },

  checkReroute: function() {
    if (!this.navActive || this.destLat === null || this.destLon === null) return;
    if (this.gpsLat === null || this.gpsLon === null) return;
    if (!this.routeCoords || this.routeCoords.length < 2) return;
    var now = (new Date()).getTime();
    if (now - this.lastRerouteTs < 8000) return;

    var minKm = 99999;
    var step = Math.max(1, Math.floor(this.routeCoords.length / 80));
    for (var i = 0; i < this.routeCoords.length; i += step) {
      var d = this.calcDistanceKm(this.gpsLat, this.gpsLon, this.routeCoords[i][1], this.routeCoords[i][0]);
      if (d < minKm) minKm = d;
    }
    if (minKm > 0.08) {
      this.lastRerouteTs = now;
      this.fetchRouteToDest(this.destLat, this.destLon);
    }
  },

  fetchRouteToDest: function(destLat, destLon) {
    this.lastRerouteTs = (new Date()).getTime();
    var self = this;
    var startLat = (this.gpsLat !== null) ? this.gpsLat : this.centerLat;
    var startLon = (this.gpsLon !== null) ? this.gpsLon : this.centerLon;
    if (startLat === null || startLon === null) return;
    var url = 'https://router.project-osrm.org/route/v1/driving/' +
      startLon + ',' + startLat + ';' + destLon + ',' + destLat +
      '?overview=full&geometries=geojson';
    $.ajax({
      url: url,
      dataType: 'json',
      timeout: 8000,
      success: function(res) {
        if (res && res.routes && res.routes.length && res.routes[0].geometry) {
          var r = res.routes[0];
          self.routeCoords = r.geometry.coordinates;
          self.routeDistMeters = r.distance || 0;
          self.routeDurSec = r.duration || 0;
          try {
            if (window.localStorage) {
              localStorage.setItem('maps.lastRoute', JSON.stringify({
                coords: self.routeCoords,
                dist: self.routeDistMeters,
                dur: self.routeDurSec,
                destLat: destLat,
                destLon: destLon
              }));
            }
          } catch (e) {}
          self.updateMarker();
          self.updateHud();
        }
      }
    });
  },

  calcDistanceKm: function(lat1, lon1, lat2, lon2) {
    var R = 6371;
    var dLat = (lat2 - lat1) * Math.PI / 180;
    var dLon = (lon2 - lon1) * Math.PI / 180;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  },

  calcBearingLabel: function(lat1, lon1, lat2, lon2) {
    var dLon = (lon2 - lon1) * Math.PI / 180;
    var y = Math.sin(dLon) * Math.cos(lat2 * Math.PI / 180);
    var x = Math.cos(lat1 * Math.PI / 180) * Math.sin(lat2 * Math.PI / 180) -
      Math.sin(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.cos(dLon);
    var brng = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    var dirs = ['Utara', 'Timur Laut', 'Timur', 'Tenggara', 'Selatan', 'Barat Daya', 'Barat', 'Barat Laut'];
    return dirs[Math.round(brng / 45) % 8];
  },

  dropPinAtScreen: function(pageX, pageY) {
    var off = this.root.offset();
    var lx = pageX - off.left;
    var ly = pageY - off.top;
    var w = this.root.width() || 800;
    var h = this.root.height() || 480;
    var dx = lx - w / 2;
    var dy = ly - h / 2;
    var rot = this.getCurrentRotation();
    var scaleFactor = (rot !== 0) ? 1.25 : 1;
    if (rot !== 0) {
      var rad = -rot * Math.PI / 180;
      var ux = (dx * Math.cos(rad) - dy * Math.sin(rad)) / scaleFactor;
      var uy = (dx * Math.sin(rad) + dy * Math.cos(rad)) / scaleFactor;
      dx = ux;
      dy = uy;
    }
    var tx = this.lon2tileX(this.centerLon, this.zoom) + dx / 256;
    var ty = this.lat2tileY(this.centerLat, this.zoom) + dy / 256;
    var lat = this.tileY2lat(ty, this.zoom);
    var lon = this.tileX2lon(tx, this.zoom);

    this.navActive = false;
    this.destLat = lat;
    this.destLon = lon;
    this.routeCoords = null;
    this.routeDistMeters = 0;
    this.routeDurSec = 0;
    this.selectedArea = {
      name: lat.toFixed(4) + ', ' + lon.toFixed(4),
      lat: lat,
      lon: lon,
      bbox: [lat - 0.03, lat + 0.03, lon - 0.03, lon + 0.03],
      z: [12, 15]
    };
    this.fetchRouteToDest(lat, lon);
    this.updateMarker();
    this.updateHud();
  },

  toggleNavigation: function() {
    if (!this.navActive) {
      this.navActive = true;
      this.followGps = true;
      this.headingUp = true;
      this.autoZoom = true;
      this.zoom = 17;
      this.recenter();
      this.applyViewMode();
    } else {
      this.navActive = false;
      this.destLat = null;
      this.destLon = null;
      this.routeCoords = null;
      this.routeDistMeters = 0;
      this.routeDurSec = 0;
      try {
        if (window.localStorage) localStorage.removeItem('maps.lastRoute');
      } catch (e) {}
      this.renderMap();
    }
    this.updateHud();
  },

  selectOfflineArea: function(area) {
    this.saveSearchHistory(area);
    this.selectedArea = area;
    this.selectedZRange = area.z || [12, 15];
    this.followGps = false;
    this.navActive = false;
    this.destLat = area.lat;
    this.destLon = area.lon;
    this.fetchRouteToDest(area.lat, area.lon);
    this.centerLat = area.lat;
    this.centerLon = area.lon;
    this.zoom = Math.min(18, Math.max(12, this.selectedZRange[1]));
    this.updateViewTransform();
    this.renderMap();
    this.searchPanel.removeClass('open');

    this.searchPanel.find('.maps-dl-box').addClass('visible');
    this.searchPanel.find('.maps-dl-title').text(area.name);
    var zStr = this.selectedZRange[0] + ',' + this.selectedZRange[1];
    this.searchPanel.find('.maps-zoom-pill').removeClass('active');
    this.searchPanel.find('.maps-zoom-pill[data-z="' + zStr + '"]').addClass('active');
    this.updateTileEstimate();
  },

  computeAreaTiles: function(bbox, zMin, zMax, maxLimit) {
    var tiles = [];
    for (var z = zMin; z <= zMax; z++) {
      var x1 = Math.floor(this.lon2tileX(bbox[2], z));
      var x2 = Math.floor(this.lon2tileX(bbox[3], z));
      var y1 = Math.floor(this.lat2tileY(bbox[1], z));
      var y2 = Math.floor(this.lat2tileY(bbox[0], z));
      var maxT = Math.pow(2, z) - 1;
      var minX = Math.max(0, Math.min(x1, x2));
      var maxX = Math.min(maxT, Math.max(x1, x2));
      var minY = Math.max(0, Math.min(y1, y2));
      var maxY = Math.min(maxT, Math.max(y1, y2));
      for (var x = minX; x <= maxX; x++) {
        for (var y = minY; y <= maxY; y++) {
          tiles.push([z, x, y]);
          if (maxLimit && tiles.length >= maxLimit) return tiles;
        }
      }
    }
    return tiles;
  },

  computeRouteTiles: function(coords, zMin, zMax, maxLimit) {
    var tiles = [];
    var seen = {};
    for (var z = zMin; z <= zMax; z++) {
      var maxT = Math.pow(2, z) - 1;
      for (var i = 0; i < coords.length; i += 2) {
        var cx = Math.floor(this.lon2tileX(coords[i][0], z));
        var cy = Math.floor(this.lat2tileY(coords[i][1], z));
        for (var dx = -1; dx <= 1; dx++) {
          for (var dy = -1; dy <= 1; dy++) {
            var tx = cx + dx;
            var ty = cy + dy;
            if (tx < 0 || tx > maxT || ty < 0 || ty > maxT) continue;
            var k = z + '/' + tx + '/' + ty;
            if (!seen[k]) {
              seen[k] = true;
              tiles.push([z, tx, ty]);
              if (maxLimit && tiles.length >= maxLimit) return tiles;
            }
          }
        }
      }
    }
    return tiles;
  },

  openRadiusDialog: function() {
    this.dlModal.find('.maps-radius-pills [data-r="route"]').toggle(!!(this.routeCoords && this.routeCoords.length));
    this.updateRadiusArea();
    this.dlModal.addClass('open');
  },

  updateRadiusArea: function() {
    if (this.routeMode && this.routeCoords && this.routeCoords.length) {
      this.selectedArea = { name: 'Koridor Rute', isRoute: true };
      this.updateTileEstimate();
      return;
    }
    var lat = (this.destLat !== null) ? this.destLat : this.centerLat;
    var lon = (this.destLon !== null) ? this.destLon : this.centerLon;
    var r = this.selectedRadiusKm || 5;
    var dLat = r / 111.0;
    var dLon = r / (111.0 * Math.cos(lat * Math.PI / 180));
    this.selectedArea = {
      name: 'Radius ' + r + ' km',
      lat: lat,
      lon: lon,
      bbox: [lat - dLat, lat + dLat, lon - dLon, lon + dLon],
      z: this.selectedZRange
    };
    this.updateTileEstimate();
  },

  updateTileEstimate: function() {
    if (!this.selectedArea) return;
    var tiles = (this.selectedArea.isRoute && this.routeCoords)
      ? this.computeRouteTiles(this.routeCoords, this.selectedZRange[0], this.selectedZRange[1], 20001)
      : this.computeAreaTiles(this.selectedArea.bbox, this.selectedZRange[0], this.selectedZRange[1], 20001);
    var count = tiles.length;
    var mb = Math.max(1, Math.round((count * 12) / 1024));
    var warn = count > 20000 ? ' (terlalu besar, perkecil radius/zoom)' : '';
    var text = 'Estimasi: ~' + (count > 20000 ? '20.000+' : count) + ' tile (~' + mb + ' MB)' + warn;
    this.searchPanel.find('.maps-dl-meta').css('color', '').text(text);
    this.searchPanel.find('.maps-start-dl').prop('disabled', count > 20000);
    this.dlModal.find('.maps-dl-meta').css('color', '').text(text);
    this.dlModal.find('.maps-modal-start').prop('disabled', count > 20000);
  },

  startBatchDownload: function() {
    if (this.batchRunning) {
      this.batchRunning = false;
      this.batchQueue = [];
      this.searchPanel.find('.maps-start-dl').removeClass('danger').text('Download ke USB');
      this.dlModal.find('.maps-modal-start').removeClass('danger').text('Download ke USB');
      return;
    }
    if (!this.selectedArea) return;
    var getTiles = (this.selectedArea.isRoute && this.routeCoords)
      ? this.computeRouteTiles(this.routeCoords, this.selectedZRange[0], this.selectedZRange[1], 20000)
      : this.computeAreaTiles(this.selectedArea.bbox, this.selectedZRange[0], this.selectedZRange[1], 20000);
    if (!this.usbReady) {
      this.detectUsbMount();
      if (window.location.protocol === 'file:') {
        var msg = 'USB belum terdeteksi — colok USB di head unit Mazda.';
        this.searchPanel.find('.maps-dl-meta').css('color', '#d93025').text(msg);
        this.dlModal.find('.maps-dl-meta').css('color', '#d93025').text(msg);
        return;
      }
      this.batchTotal = getTiles.length;
      this.batchDone = 0;
      this.batchRunning = true;
      this.searchPanel.find('.maps-progress-wrap').show();
      this.searchPanel.find('.maps-start-dl').addClass('danger').text('Stop Download');
      this.dlModal.find('.maps-progress-wrap').show();
      this.dlModal.find('.maps-modal-start').addClass('danger').text('Stop Download');
      var self = this;
      var simTimer = setInterval(function() {
        if (!self.batchRunning) {
          clearInterval(simTimer);
          return;
        }
        self.batchDone = Math.min(self.batchTotal, self.batchDone + Math.max(1, Math.ceil(self.batchTotal / 20)));
        self.updateBatchProgress();
        if (self.batchDone >= self.batchTotal) {
          clearInterval(simTimer);
          self.batchRunning = false;
          self.searchPanel.find('.maps-start-dl').removeClass('danger').text('Selesai! Download Lagi');
          self.dlModal.find('.maps-modal-start').removeClass('danger').text('Selesai! Download Lagi');
        }
      }, 150);
      return;
    }
    this.batchQueue = getTiles;
    this.batchTotal = getTiles.length;
    this.batchDone = 0;
    this.batchRunning = true;
    this.searchPanel.find('.maps-progress-wrap').show();
    this.searchPanel.find('.maps-start-dl').addClass('danger').text('Stop Download');
    this.dlModal.find('.maps-progress-wrap').show();
    this.dlModal.find('.maps-modal-start').addClass('danger').text('Stop Download');
    this.updateBatchProgress();
    for (var i = 0; i < 4; i++) {
      this.pumpBatchQueue();
    }
  },

  pumpBatchQueue: function() {
    if (!this.batchRunning) return;
    if (this.batchQueue.length === 0) {
      if (this.batchDone >= this.batchTotal) {
        this.batchRunning = false;
        this.searchPanel.find('.maps-start-dl').removeClass('danger').text('Selesai! Download Lagi');
        this.dlModal.find('.maps-modal-start').removeClass('danger').text('Selesai! Download Lagi');
      }
      return;
    }
    var t = this.batchQueue.shift();
    this.cacheTileToUsb(t[0], t[1], t[2]);
  },

  updateBatchProgress: function() {
    var pct = this.batchTotal > 0 ? Math.min(100, Math.round((this.batchDone / this.batchTotal) * 100)) : 0;
    this.searchPanel.find('.maps-progress-bar').css('width', pct + '%');
    this.searchPanel.find('.maps-dl-meta').text('Mengunduh: ' + this.batchDone + ' / ' + this.batchTotal + ' (' + pct + '%)');
    this.dlModal.find('.maps-progress-bar').css('width', pct + '%');
    this.dlModal.find('.maps-dl-meta').text('Mengunduh: ' + this.batchDone + ' / ' + this.batchTotal + ' (' + pct + '%)');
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
    this.controlsEl.find('.maps-rot-left').on('click', function(e) {
      e.stopPropagation();
      self.rotateBy(-15);
    });
    this.controlsEl.find('.maps-rot-right').on('click', function(e) {
      e.stopPropagation();
      self.rotateBy(15);
    });
    this.controlsEl.find('.maps-rotate').on('click', function(e) {
      e.stopPropagation();
      self.toggleHeadingUp();
    });
    this.controlsEl.find('.maps-theme').on('click', function(e) {
      e.stopPropagation();
      self.toggleTheme();
    });
    this.controlsEl.find('.maps-recenter').on('click', function(e) {
      e.stopPropagation();
      self.recenter();
    });

    this.searchFab.on('click', function(e) {
      e.stopPropagation();
      self.searchPanel.addClass('open');
      if (!self.searchPanel.find('.maps-search-input').val()) {
        self.renderSearchHistory();
      }
    });
    this.searchPanel.on('mousedown touchstart', function(e) {
      e.stopPropagation();
    });
    this.searchPanel.find('.maps-close-search').on('click', function() {
      self.searchPanel.removeClass('open');
    });
    this.searchPanel.find('.maps-do-search').on('click', function() {
      self.searchLocation(self.searchPanel.find('.maps-search-input').val());
    });
    this.searchPanel.find('.maps-search-input').on('keydown', function(e) {
      if (e.which === 13) {
        self.searchLocation($(this).val());
      }
    }).on('input', function() {
      if (!$(this).val()) {
        self.renderSearchHistory();
      }
    });
    this.searchPanel.find('.maps-chip').on('click', function() {
      var idx = parseInt($(this).attr('data-idx'), 10);
      self.selectOfflineArea(self.PRESETS[idx]);
    });
    this.searchPanel.find('.maps-zoom-pill').on('click', function() {
      var parts = $(this).attr('data-z').split(',');
      self.selectedZRange = [parseInt(parts[0], 10), parseInt(parts[1], 10)];
      self.searchPanel.find('.maps-zoom-pill').removeClass('active');
      $(this).addClass('active');
      self.updateTileEstimate();
    });
    this.searchPanel.find('.maps-start-dl').on('click', function() {
      self.startBatchDownload();
    });

    this.dlFab.on('click', function(e) {
      e.stopPropagation();
      self.openRadiusDialog();
    });
    this.dlModal.on('mousedown touchstart', function(e) {
      e.stopPropagation();
    });
    this.dlModal.find('.maps-dl-close').on('click', function() {
      self.dlModal.removeClass('open');
    });
    this.dlModal.find('.maps-radius-pills .maps-zoom-pill').on('click', function() {
      var val = $(this).attr('data-r');
      if (val === 'route') {
        self.routeMode = true;
      } else {
        self.routeMode = false;
        self.selectedRadiusKm = parseInt(val, 10);
      }
      self.dlModal.find('.maps-radius-pills .maps-zoom-pill').removeClass('active');
      $(this).addClass('active');
      self.updateRadiusArea();
    });
    this.dlModal.find('.maps-modal-zoom-pills .maps-zoom-pill').on('click', function() {
      var parts = $(this).attr('data-z').split(',');
      self.selectedZRange = [parseInt(parts[0], 10), parseInt(parts[1], 10)];
      self.dlModal.find('.maps-modal-zoom-pills .maps-zoom-pill').removeClass('active');
      $(this).addClass('active');
      self.updateRadiusArea();
    });
    this.dlModal.find('.maps-modal-start').on('click', function() {
      self.startBatchDownload();
    });

    this.navBtn.on('click', function(e) {
      e.stopPropagation();
      self.toggleNavigation();
    });

    this.root.on('contextmenu', function(e) {
      e.preventDefault();
      self.dropPinAtScreen(e.pageX, e.pageY);
    });

    this.root.on('mousedown touchstart', function(e) {
      var touches = e.originalEvent.touches;
      if (self.holdTimer) {
        clearTimeout(self.holdTimer);
        self.holdTimer = null;
      }
      if (touches && touches.length === 2) {
        self.dragState = null;
        var dx = touches[1].pageX - touches[0].pageX;
        var dy = touches[1].pageY - touches[0].pageY;
        self.pinchDist = Math.sqrt(dx * dx + dy * dy);
        return;
      }
      var pt = touches ? touches[0] : e;
      if (touches && touches.length === 1) {
        var now = (new Date()).getTime();
        if (self.lastTapPos && (now - self.lastTapTime) < 320) {
          var tdx = pt.pageX - self.lastTapPos.x;
          var tdy = pt.pageY - self.lastTapPos.y;
          if ((tdx * tdx + tdy * tdy) < 1225) {
            self.lastTapTime = 0;
            self.lastTapPos = null;
            self.setZoom(self.zoom + 1);
            return;
          }
        }
        self.lastTapTime = now;
        self.lastTapPos = { x: pt.pageX, y: pt.pageY };
      }
      self.dragState = { x: pt.pageX, y: pt.pageY };
      self.holdTimer = setTimeout(function() {
        self.holdTimer = null;
        self.dragState = null;
        self.dropPinAtScreen(pt.pageX, pt.pageY);
      }, 450);
    });

    this.root.on('mousemove touchmove', function(e) {
      var touches = e.originalEvent.touches;
      if (touches && touches.length === 2 && self.pinchDist) {
        if (self.holdTimer) { clearTimeout(self.holdTimer); self.holdTimer = null; }
        e.preventDefault();
        var pdx = touches[1].pageX - touches[0].pageX;
        var pdy = touches[1].pageY - touches[0].pageY;
        var dist = Math.sqrt(pdx * pdx + pdy * pdy);
        if (dist / self.pinchDist >= 1.35) {
          self.pinchDist = dist;
          self.setZoom(self.zoom + 1);
        } else if (dist / self.pinchDist <= 0.72) {
          self.pinchDist = dist;
          self.setZoom(self.zoom - 1);
        }
        return;
      }
      if (!self.dragState) return;
      var pt = touches ? touches[0] : e;
      var dx = pt.pageX - self.dragState.x;
      var dy = pt.pageY - self.dragState.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        if (self.holdTimer) { clearTimeout(self.holdTimer); self.holdTimer = null; }
        self.dragState.x = pt.pageX;
        self.dragState.y = pt.pageY;
        self.panByPixels(-dx, -dy);
      }
    });

    this.root.on('mouseup touchend mouseleave', function() {
      if (self.holdTimer) { clearTimeout(self.holdTimer); self.holdTimer = null; }
      self.dragState = null;
      self.pinchDist = null;
    });

    this.root.on('wheel', function(e) {
      e.preventDefault();
      var delta = e.originalEvent.deltaY;
      if (delta < 0) {
        self.setZoom(self.zoom + 1);
      } else if (delta > 0) {
        self.setZoom(self.zoom - 1);
      }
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

  setZoom: function(z, fromAuto) {
    if (z < 4) z = 4;
    if (z > 18) z = 18;
    if (!fromAuto) {
      this.autoZoom = false;
    }
    if (z !== this.zoom) {
      this.zoom = z;
      this.renderMap();
    }
  },

  panByPixels: function(dx, dy) {
    this.followGps = false;
    var rot = this.getCurrentRotation();
    if (rot !== 0) {
      var rad = -rot * Math.PI / 180;
      var rdx = (dx * Math.cos(rad) - dy * Math.sin(rad)) / 1.25;
      var rdy = (dx * Math.sin(rad) + dy * Math.cos(rad)) / 1.25;
      dx = rdx;
      dy = rdy;
    }
    var cx = this.lon2tileX(this.centerLon, this.zoom) + dx / 256;
    var cy = this.lat2tileY(this.centerLat, this.zoom) + dy / 256;
    this.centerLon = this.tileX2lon(cx, this.zoom);
    this.centerLat = this.tileY2lat(cy, this.zoom);
    this.renderMap();
  },

  recenter: function() {
    this.followGps = true;
    this.autoZoom = true;
    if (this.gpsLat !== null && this.gpsLon !== null) {
      this.centerLat = this.gpsLat;
      this.centerLon = this.gpsLon;
    }
    this.updateViewTransform();
    this.renderMap();
  },

  renderMap: function(lightUpdate) {
    if (!this.tileLayer) return;

    var self = this;
    var w = this.root.width() || 800;
    var h = this.root.height() || 480;
    var z = this.zoom;
    var maxTile = Math.pow(2, z);

    var centerTileX = this.lon2tileX(this.centerLon, z);
    var centerTileY = this.lat2tileY(this.centerLat, z);

    var needReanchor = !lightUpdate ||
      this.anchorX === null ||
      this.anchorZ !== z ||
      this.anchorTheme !== this.theme ||
      Math.abs(centerTileX - this.anchorX) > 1.25 ||
      Math.abs(centerTileY - this.anchorY) > 1.25;

    if (!needReanchor) {
      this.updateViewTransform();
      this.updateHud();
      return;
    }

    this.anchorX = Math.floor(centerTileX);
    this.anchorY = Math.floor(centerTileY);
    this.anchorZ = z;
    this.anchorTheme = this.theme;

    var pad = (self.manualAngle !== null || self.headingUp) ? 320 : 128;
    var cols = Math.ceil((w + pad * 2) / 256) + 2;
    var rows = Math.ceil((h + pad * 2) / 256) + 2;
    var halfC = Math.floor(cols / 2);
    var halfR = Math.floor(rows / 2);

    var needed = {};

    for (var dx = -halfC; dx <= halfC; dx++) {
      for (var dy = -halfR; dy <= halfR; dy++) {
        var tx = ((this.anchorX + dx) % maxTile + maxTile) % maxTile;
        var ty = this.anchorY + dy;
        if (ty < 0 || ty >= maxTile) continue;

        var px = Math.round(w / 2 + dx * 256);
        var py = Math.round(h / 2 + dy * 256);

        var key = self.theme + '/' + z + '/' + tx + '/' + ty + '/' + dx + '/' + dy;
        needed[key] = true;

        if (self.activeTiles[key]) {
          continue;
        }

        (function(tileKey, tileZ, tileX, tileY, leftPx, topPx) {
          var remoteUrl = self.getTileUrl(tileZ, tileX, tileY);
          var wrap = $('<div class="maps-tile-wrap"></div>').css({ left: leftPx + 'px', top: topPx + 'px' });
          var img = $('<img class="maps-tile" alt="" />').css({ left: '0px', top: '0px' });
          wrap.append(img);

          function tryOverzoom(parentZ) {
            var minZ = Math.max(8, tileZ - 6);
            if (!self.usbReady || parentZ < minZ) return;
            var scale = Math.pow(2, tileZ - parentZ);
            var ppx = Math.floor(tileX / scale);
            var ppy = Math.floor(tileY / scale);
            var subX = tileX - ppx * scale;
            var subY = tileY - ppy * scale;
            img.off('error').on('error', function() {
              tryOverzoom(parentZ - 1);
            });
            img.css({
              width: (256 * scale) + 'px',
              height: (256 * scale) + 'px',
              left: (-subX * 256) + 'px',
              top: (-subY * 256) + 'px'
            });
            img.attr('src', 'file://' + self.usbMount + '/maps/tiles/' + parentZ + '/' + ppx + '/' + ppy + '.png');
          }

          if (self.usbReady) {
            var localUrl = 'file://' + self.usbMount + '/maps/tiles/' + tileZ + '/' + tileX + '/' + tileY + '.png';
            img.on('error', function() {
              var step = this.getAttribute('data-fallback') || '0';
              if (step === '0') {
                this.setAttribute('data-fallback', '1');
                this.src = remoteUrl;
                self.cacheTileToUsb(tileZ, tileX, tileY);
              } else if (step === '1') {
                this.setAttribute('data-fallback', '2');
                tryOverzoom(tileZ - 1);
              }
            });
            img.attr('src', localUrl);
          } else {
            img.attr('src', remoteUrl);
          }

          self.activeTiles[tileKey] = wrap;
          self.tileLayer.append(wrap);
        })(key, z, tx, ty, px, py);
      }
    }

    for (var oldKey in self.activeTiles) {
      if (self.activeTiles.hasOwnProperty(oldKey) && !needed[oldKey]) {
        self.activeTiles[oldKey].remove();
        delete self.activeTiles[oldKey];
      }
    }

    this.updateViewTransform();
    this.updateHud();
  },

  updateMarker: function(w, h, cX, cY) {
    if (!this.markerEl) return;
    w = w || this.root.width() || 800;
    h = h || this.root.height() || 480;
    var lat = this.gpsLat !== null ? this.gpsLat : this.centerLat;
    var lon = this.gpsLon !== null ? this.gpsLon : this.centerLon;

    cX = (cX !== undefined) ? cX : this.lon2tileX(this.centerLon, this.zoom);
    cY = (cY !== undefined) ? cY : this.lat2tileY(this.centerLat, this.zoom);
    var mX = this.lon2tileX(lon, this.zoom);
    var mY = this.lat2tileY(lat, this.zoom);

    var px = w / 2 + (mX - cX) * 256;
    var py = h / 2 + (mY - cY) * 256;
    var rot = this.getCurrentRotation();
    var scaleFactor = (rot !== 0) ? 1.25 : 1;
    var markerRot = +(this.heading + rot).toFixed(2);

    if (rot !== 0) {
      var rad = rot * Math.PI / 180;
      var rx = (px - w / 2) * scaleFactor;
      var ry = (py - h / 2) * scaleFactor;
      px = w / 2 + rx * Math.cos(rad) - ry * Math.sin(rad);
      py = h / 2 + rx * Math.sin(rad) + ry * Math.cos(rad);
    }

    this.markerEl.css({
      left: px.toFixed(2) + 'px',
      top: py.toFixed(2) + 'px',
      transform: 'translate(-50%, -50%) rotate(' + markerRot + 'deg)'
    });

    if (this.routeCanvas && this.routeCanvas[0]) {
      var hasRouteOrDest = (this.routeCoords && this.routeCoords.length > 1) || (this.destLat !== null && this.destLon !== null);
      if (hasRouteOrDest || !this.routeCleared) {
        var cvs = this.routeCanvas[0];
        if (cvs.width !== w || cvs.height !== h) {
          cvs.width = w;
          cvs.height = h;
        }
        var ctx = cvs.getContext('2d');
        ctx.clearRect(0, 0, w, h);
        this.routeCleared = !hasRouteOrDest;
        if (this.routeCoords && this.routeCoords.length > 1) {
          ctx.save();
          ctx.translate(w / 2, h / 2);
          if (rot !== 0) {
            ctx.rotate(rot * Math.PI / 180);
            ctx.scale(scaleFactor, scaleFactor);
          }
          ctx.beginPath();
          for (var ri = 0; ri < this.routeCoords.length; ri++) {
            var ptX = (this.lon2tileX(this.routeCoords[ri][0], this.zoom) - cX) * 256;
            var ptY = (this.lat2tileY(this.routeCoords[ri][1], this.zoom) - cY) * 256;
            if (ri === 0) ctx.moveTo(ptX, ptY);
            else ctx.lineTo(ptX, ptY);
          }
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.strokeStyle = '#1967d2';
          ctx.lineWidth = 7 / scaleFactor;
          ctx.stroke();
          ctx.strokeStyle = '#4285f4';
          ctx.lineWidth = 4.5 / scaleFactor;
          ctx.stroke();
          ctx.restore();
        } else if (this.destLat !== null && this.destLon !== null) {
          ctx.save();
          ctx.translate(w / 2, h / 2);
          if (rot !== 0) {
            ctx.rotate(rot * Math.PI / 180);
            ctx.scale(scaleFactor, scaleFactor);
          }
          var sX = (this.lon2tileX(lon, this.zoom) - cX) * 256;
          var sY = (this.lat2tileY(lat, this.zoom) - cY) * 256;
          var eX = (this.lon2tileX(this.destLon, this.zoom) - cX) * 256;
          var eY = (this.lat2tileY(this.destLat, this.zoom) - cY) * 256;
          ctx.beginPath();
          ctx.moveTo(sX, sY);
          ctx.lineTo(eX, eY);
          ctx.lineCap = 'round';
          ctx.strokeStyle = '#1967d2';
          ctx.lineWidth = 7 / scaleFactor;
          ctx.stroke();
          ctx.strokeStyle = '#4285f4';
          ctx.lineWidth = 4.5 / scaleFactor;
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    if (this.destEl) {
      if (this.destLat !== null && this.destLon !== null) {
        var dX = this.lon2tileX(this.destLon, this.zoom);
        var dY = this.lat2tileY(this.destLat, this.zoom);
        var dxPx = (dX - cX) * 256 * scaleFactor;
        var dyPx = (dY - cY) * 256 * scaleFactor;
        if (rot !== 0) {
          var dRad = rot * Math.PI / 180;
          var rdx = dxPx * Math.cos(dRad) - dyPx * Math.sin(dRad);
          var rdy = dxPx * Math.sin(dRad) + dyPx * Math.cos(dRad);
          dxPx = rdx;
          dyPx = rdy;
        }
        this.destEl.css({
          left: Math.round(w / 2 + dxPx) + 'px',
          top: Math.round(h / 2 + dyPx) + 'px',
          transform: 'translate(-50%, -95%)',
          display: 'block'
        });
      } else {
        this.destEl.hide();
      }
    }
  },

  updateHud: function() {
    if (!this.hudEl) return;
    var parts = [];
    if (this.destLat !== null && this.destLon !== null) {
      var curLat = (this.gpsLat !== null) ? this.gpsLat : this.centerLat;
      var curLon = (this.gpsLon !== null) ? this.gpsLon : this.centerLon;
      var distKm = this.calcDistanceKm(curLat, curLon, this.destLat, this.destLon);
      var dir = this.calcBearingLabel(curLat, curLon, this.destLat, this.destLon);
      if (this.routeDurSec > 0) {
        var mins = Math.max(1, Math.round(this.routeDurSec / 60));
        parts.push(distKm.toFixed(1) + ' km · ' + mins + ' mnt · ' + dir);
      } else {
        parts.push(distKm.toFixed(1) + ' km · ' + dir);
      }
    }
    if (this.usbReady) parts.push('USB');
    if (this.pendingDownloads > 0) parts.push('Downloading...');
    var infoStr = parts.join(' · ');
    var hudKey = this.speed + '|' + infoStr + '|' + this.followGps + '|' + this.navActive + '|' + (this.destLat !== null);
    if (hudKey === this.lastHudKey) return;
    this.lastHudKey = hudKey;

    this.hudEl.find('.maps-speed-val').text(this.speed);
    var infoEl = this.hudEl.find('.maps-info');
    if (parts.length > 0) {
      infoEl.text(infoStr).show();
    } else {
      infoEl.text('').hide();
    }
    this.controlsEl.find('.maps-recenter').toggleClass('active', this.followGps);
    if (this.navBtn) {
      if (this.destLat !== null && this.destLon !== null) {
        this.navBtn.show().toggleClass('navigating', this.navActive).html(this.navActive ? '&#9632; Stop' : '&#9654; Start');
      } else {
        this.navBtn.hide();
      }
    }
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
      case 'selectHold':
        this.toggleTheme();
        break;
      case 'upHold':
        if (this.searchPanel.hasClass('open')) {
          this.searchPanel.removeClass('open');
        } else {
          this.searchPanel.addClass('open');
          this.renderSearchHistory();
        }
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
