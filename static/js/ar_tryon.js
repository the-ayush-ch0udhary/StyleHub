/**
 * StyleHub - Virtual Try-On (AR) Studio Engine
 * Real-time body-pose augmented reality garment fitting using MediaPipe Pose Landmarker
 * and HTML5 Canvas compositing. Supports Live Webcam, Photo Upload, and Studio Models.
 */

const MEDIAPIPE_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';
const MEDIAPIPE_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';
const POSE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

const SIZE_SCALE_FACTORS = {
  XS: 0.91,
  S: 0.95,
  M: 1.00,
  L: 1.06,
  XL: 1.12,
  XXL: 1.18,
  '3XL': 1.24,
  '28': 0.92,
  '30': 0.96,
  '32': 1.00,
  '34': 1.06,
  '36': 1.12,
  'UK 6': 0.94,
  'UK 7': 0.97,
  'UK 8': 1.00,
  'UK 9': 1.03,
  'UK 10': 1.07,
  'UK 11': 1.11,
  'Free Size': 1.00,
};

const POSE_CONNECTIONS = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 31], [28, 32],
];

class StyleHubARStudio {
  constructor() {
    this.catalog = JSON.parse(document.getElementById('ar-catalog-data')?.textContent || '[]');
    this.initialIds = JSON.parse(document.getElementById('ar-initial-ids')?.textContent || '[]');
    this.studioModels = JSON.parse(document.getElementById('ar-studio-models')?.textContent || '[]');
    this.boot = window.AR_TRYON_BOOT || {};

    this.catalogById = new Map(this.catalog.map(p => [p.id, p]));

    // Active layered garments keyed by archetype slot (tops, outerwear, dress, bottoms, footwear, accessories)
    this.activeLayers = new Map();
    this.focusedProductId = null;
    this.cutoutCache = new Map();
    this.tintCanvas = document.createElement('canvas');
    this.bgSnapshotCanvas = document.createElement('canvas');

    // Source state: 'model' | 'photo' | 'camera'
    this.sourceMode = 'model';
    this.mirrorCamera = true;
    this.showSkeleton = false;
    this.cameraStream = null;
    this.currentImage = null;
    this.smoothedLandmarks = null;
    this.lastPoseTimestamp = -1;
    this.rafId = null;

    // MediaPipe pose instances
    this.visionModule = null;
    this.videoLandmarker = null;
    this.imageLandmarker = null;
    this.poseReady = false;

    // Filter state
    this.filterArchetype = 'all';
    this.searchQuery = '';

    // Drag interaction state
    this.isDragging = false;
    this.dragStart = { x: 0, y: 0, ox: 0, oy: 0 };

    this.cacheDom();
    this.bindEvents();
    this.initInitialSelection();
    this.loadInitialStudioModel();
    this.initPoseAI();
    this.startRenderLoop();
  }

  cacheDom() {
    this.videoEl = document.getElementById('ar-webcam-video');
    this.canvas = document.getElementById('ar-output-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.stageContainer = document.getElementById('ar-stage-container');

    this.statusPill = document.getElementById('ar-engine-status-pill');
    this.trackingBadge = document.getElementById('ar-tracking-badge');
    this.stageOverlay = document.getElementById('ar-stage-overlay');
    this.overlayTitle = document.getElementById('ar-overlay-title');
    this.overlayMsg = document.getElementById('ar-overlay-msg');
    this.overlaySpinner = document.getElementById('ar-overlay-spinner');

    this.wardrobeList = document.getElementById('ar-wardrobe-list');
    this.activeLayersList = document.getElementById('ar-active-layers-list');
    this.activeLayersBadge = document.getElementById('ar-active-layers-badge');
    this.presetsBar = document.getElementById('ar-studio-presets-bar');

    this.cameraBtn = document.getElementById('ar-mode-camera-btn');
    this.modelBtn = document.getElementById('ar-mode-model-btn');
    this.stopCamBtn = document.getElementById('ar-stop-camera-btn');
    this.mirrorBtn = document.getElementById('ar-mirror-toggle-btn');
    this.skeletonBtn = document.getElementById('ar-skeleton-toggle-btn');
    this.photoInput = document.getElementById('ar-photo-upload-input');
    this.captureBtn = document.getElementById('ar-capture-btn');

    // Inspector & Calibration
    this.noFocusMsg = document.getElementById('ar-no-focus-msg');
    this.focusDetails = document.getElementById('ar-focus-details');
    this.focusArchetype = document.getElementById('ar-focus-archetype');
    this.focusThumb = document.getElementById('ar-focus-thumb');
    this.focusBrand = document.getElementById('ar-focus-brand');
    this.focusTitle = document.getElementById('ar-focus-title');
    this.focusPrice = document.getElementById('ar-focus-price');
    this.focusDetailLink = document.getElementById('ar-focus-detail-link');
    this.sizePills = document.getElementById('ar-size-pills');
    this.sizeFitLabel = document.getElementById('ar-size-fit-label');
    this.colorSwatches = document.getElementById('ar-color-swatches');
    this.selectedColorName = document.getElementById('ar-selected-color-name');
    this.colorTintToggle = document.getElementById('ar-color-tint-toggle');
    this.addToBagBtn = document.getElementById('ar-add-to-bag-btn');
    this.addOutfitBtn = document.getElementById('ar-add-outfit-btn');

    this.ctrlScale = document.getElementById('ar-ctrl-scale');
    this.ctrlY = document.getElementById('ar-ctrl-y');
    this.ctrlX = document.getElementById('ar-ctrl-x');
    this.ctrlRot = document.getElementById('ar-ctrl-rot');
    this.ctrlOpacity = document.getElementById('ar-ctrl-opacity');
    this.valScale = document.getElementById('ar-val-scale');
    this.valY = document.getElementById('ar-val-y');
    this.valX = document.getElementById('ar-val-x');
    this.valRot = document.getElementById('ar-val-rot');
    this.valOpacity = document.getElementById('ar-val-opacity');

    this.snapshotsSection = document.getElementById('ar-snapshots-section');
    this.snapshotsStrip = document.getElementById('ar-snapshots-strip');
    this.geminiBtn = document.getElementById('ar-gemini-tryon-btn');
    this.geminiBox = document.getElementById('ar-gemini-result-box');
    this.geminiTitle = document.getElementById('ar-gemini-result-title');
    this.geminiText = document.getElementById('ar-gemini-result-text');
  }

  bindEvents() {
    // Search & category filter
    document.getElementById('ar-wardrobe-search')?.addEventListener('input', (e) => {
      this.searchQuery = e.target.value.trim().toLowerCase();
      this.renderWardrobeList();
    });

    document.querySelectorAll('.ar-cat-filter').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.ar-cat-filter').forEach(b => {
          b.classList.remove('active', 'btn-dark');
          b.classList.add('btn-outline-secondary');
        });
        btn.classList.add('active', 'btn-dark');
        btn.classList.remove('btn-outline-secondary');
        this.filterArchetype = btn.dataset.arch;
        this.renderWardrobeList();
      });
    });

    // Clear all active layers
    document.getElementById('ar-clear-layers-btn')?.addEventListener('click', () => {
      this.activeLayers.clear();
      this.focusedProductId = null;
      this.renderWardrobeList();
      this.renderActiveLayers();
      this.renderInspector();
    });

    // Mode buttons
    this.cameraBtn?.addEventListener('click', () => this.startCameraMode());
    this.stopCamBtn?.addEventListener('click', () => this.stopCameraAndUseModel());
    document.getElementById('ar-overlay-fallback-btn')?.addEventListener('click', () => this.stopCameraAndUseModel());

    this.modelBtn?.addEventListener('click', () => {
      this.stopCamera();
      this.sourceMode = 'model';
      this.updateModeButtons();
      this.loadInitialStudioModel();
    });

    this.photoInput?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => this.loadPhotoSource(ev.target.result, 'photo');
      reader.readAsDataURL(file);
    });

    document.querySelectorAll('.ar-model-preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.stopCamera();
        this.sourceMode = 'model';
        this.updateModeButtons();
        this.selectPresetButton(btn);
        this.loadPhotoSource(btn.dataset.modelSrc, 'model');
      });
    });

    this.mirrorBtn?.addEventListener('click', () => {
      this.mirrorCamera = !this.mirrorCamera;
      this.mirrorBtn.classList.toggle('active', this.mirrorCamera);
    });

    this.skeletonBtn?.addEventListener('click', () => {
      this.showSkeleton = !this.showSkeleton;
      this.skeletonBtn.classList.toggle('active', this.showSkeleton);
    });

    // Calibration sliders
    const bindSlider = (el, key, formatter, isFloat = true) => {
      el?.addEventListener('input', () => {
        const layer = this.getFocusedLayer();
        if (!layer) return;
        const val = isFloat ? parseFloat(el.value) : parseInt(el.value, 10);
        layer.adjust[key] = val;
        this.syncCalibrationUI(layer);
      });
    };
    bindSlider(this.ctrlScale, 'scale');
    bindSlider(this.ctrlY, 'offsetY', null, false);
    bindSlider(this.ctrlX, 'offsetX', null, false);
    bindSlider(this.ctrlRot, 'rotation', null, false);
    bindSlider(this.ctrlOpacity, 'opacity');

    this.colorTintToggle?.addEventListener('change', () => {
      const layer = this.getFocusedLayer();
      if (!layer) return;
      layer.applyTint = this.colorTintToggle.checked;
    });

    document.getElementById('ar-reset-calibration-btn')?.addEventListener('click', () => {
      const layer = this.getFocusedLayer();
      if (!layer) return;
      layer.adjust = { scale: 1.0, offsetX: 0, offsetY: 0, rotation: 0, opacity: 0.96 };
      this.syncCalibrationUI(layer);
    });

    // Direct canvas drag & wheel resize for effortless fine-tuning
    this.canvas.addEventListener('pointerdown', (e) => {
      const layer = this.getFocusedLayer();
      if (!layer) return;
      this.isDragging = true;
      const rect = this.canvas.getBoundingClientRect();
      this.dragStart = {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        ox: layer.adjust.offsetX,
        oy: layer.adjust.offsetY,
      };
      this.canvas.setPointerCapture(e.pointerId);
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.isDragging) return;
      const layer = this.getFocusedLayer();
      if (!layer) return;
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = this.canvas.width / Math.max(1, rect.width);
      const scaleY = this.canvas.height / Math.max(1, rect.height);
      const dx = ((e.clientX - rect.left) - this.dragStart.x) * scaleX;
      const dy = ((e.clientY - rect.top) - this.dragStart.y) * scaleY;
      layer.adjust.offsetX = Math.max(-180, Math.min(180, Math.round(this.dragStart.ox + dx)));
      layer.adjust.offsetY = Math.max(-180, Math.min(180, Math.round(this.dragStart.oy + dy)));
      this.syncCalibrationUI(layer);
    });

    this.canvas.addEventListener('pointerup', () => { this.isDragging = false; });
    this.canvas.addEventListener('pointercancel', () => { this.isDragging = false; });

    this.canvas.addEventListener('wheel', (e) => {
      const layer = this.getFocusedLayer();
      if (!layer) return;
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.04 : -0.04;
      layer.adjust.scale = Math.max(0.55, Math.min(1.65, +(layer.adjust.scale + delta).toFixed(2)));
      this.syncCalibrationUI(layer);
    }, { passive: false });

    // Capture Snapshot
    this.captureBtn?.addEventListener('click', () => this.captureSnapshot());

    // Gemini AI Render / Fit Critique
    this.geminiBtn?.addEventListener('click', () => this.runGeminiAITryOn());
    document.getElementById('ar-gemini-close-btn')?.addEventListener('click', () => {
      this.geminiBox?.classList.add('d-none');
    });

    // Add to Bag actions
    this.addToBagBtn?.addEventListener('click', () => this.addFocusedToBag());
    this.addOutfitBtn?.addEventListener('click', () => this.addFullOutfitToBag());
  }

  initInitialSelection() {
    this.initialIds.forEach((pid, idx) => {
      const prod = this.catalogById.get(pid);
      if (prod) {
        this.activateGarment(prod, idx === 0);
        if (idx === 0) {
          const layer = this.activeLayers.get(prod.archetype);
          if (layer) {
            if (this.boot.initialColor && prod.colors.some(c => c.name === this.boot.initialColor)) {
              layer.selectedColor = this.boot.initialColor;
            }
            if (this.boot.initialSize && prod.sizes.includes(this.boot.initialSize)) {
              layer.selectedSize = this.boot.initialSize;
            }
          }
        }
      }
    });
    this.renderWardrobeList();
    this.renderActiveLayers();
    this.renderInspector();
  }

  loadInitialStudioModel() {
    if (!this.studioModels.length) return;
    const focusedProd = this.catalogById.get(this.focusedProductId);
    let chosen = this.studioModels[0];
    if (focusedProd) {
      if (focusedProd.is_women) {
        chosen = this.studioModels.find(m => m.id === 'female_full') || chosen;
      } else if (focusedProd.archetype === 'bottoms' || focusedProd.archetype === 'footwear') {
        chosen = this.studioModels.find(m => m.id === 'female_full') || chosen;
      } else {
        chosen = this.studioModels.find(m => m.id === 'male_portrait') || chosen;
      }
    }
    const presetBtn = document.querySelector(`.ar-model-preset-btn[data-model-id="${chosen.id}"]`);
    if (presetBtn) this.selectPresetButton(presetBtn);
    this.loadPhotoSource(chosen.image, 'model');
  }

  selectPresetButton(activeBtn) {
    document.querySelectorAll('.ar-model-preset-btn').forEach(b => {
      b.classList.remove('btn-dark', 'text-white');
      b.classList.add('btn-outline-secondary');
    });
    activeBtn.classList.remove('btn-outline-secondary');
    activeBtn.classList.add('btn-dark', 'text-white');
  }

  async initPoseAI() {
    try {
      this.visionModule = await import(MEDIAPIPE_CDN);
      const { PoseLandmarker, FilesetResolver } = this.visionModule;
      const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM);

      const createLandmarker = async (mode, delegate) => {
        return PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: POSE_MODEL_URL,
            delegate,
          },
          runningMode: mode,
          numPoses: 1,
          minPoseDetectionConfidence: 0.45,
          minPosePresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
      };

      try {
        this.imageLandmarker = await createLandmarker('IMAGE', 'GPU');
        this.videoLandmarker = await createLandmarker('VIDEO', 'GPU');
      } catch (_) {
        this.imageLandmarker = await createLandmarker('IMAGE', 'CPU');
        this.videoLandmarker = await createLandmarker('VIDEO', 'CPU');
      }

      this.poseReady = true;
      if (this.statusPill) {
        this.statusPill.className = 'badge bg-success-subtle text-success border border-success-subtle font-monospace px-2 py-1';
        this.statusPill.innerHTML = '<i class="bi bi-check-circle-fill me-1"></i> Pose AI Active';
      }

      // Run immediately on the currently loaded studio photo
      if ((this.sourceMode === 'model' || this.sourceMode === 'photo') && this.currentImage) {
        this.detectOnStaticImage(this.currentImage);
      }
    } catch (err) {
      console.warn('Pose AI unavailable (manual positioning enabled):', err);
      if (this.statusPill) {
        this.statusPill.className = 'badge bg-warning-subtle text-warning-emphasis border border-warning-subtle font-monospace px-2 py-1';
        this.statusPill.innerHTML = '<i class="bi bi-hand-index me-1"></i> Manual Fit Mode';
      }
      if (this.trackingBadge) {
        this.trackingBadge.innerHTML = '<i class="bi bi-arrows-move text-info me-1"></i> Drag &amp; Resize Mode';
      }
    }
  }

  loadPhotoSource(src, mode) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      this.sourceMode = mode;
      this.currentImage = img;
      this.smoothedLandmarks = null;
      this.updateModeButtons();
      this.resizeCanvasToContainer(img.naturalWidth, img.naturalHeight);
      if (this.poseReady && this.imageLandmarker) {
        this.detectOnStaticImage(img);
      } else {
        this.updateTrackingBadge(false);
      }
    };
    img.src = src;
  }

  detectOnStaticImage(img) {
    try {
      const result = this.imageLandmarker.detect(img);
      if (result?.landmarks?.length > 0) {
        this.smoothedLandmarks = result.landmarks[0].map(p => ({ ...p }));
        this.updateTrackingBadge(true, 'Body Landmarks Locked');
      } else {
        this.smoothedLandmarks = null;
        this.updateTrackingBadge(false, 'No body detected — drag to fit');
      }
    } catch (err) {
      console.warn('Static pose detection warning:', err);
    }
  }

  async startCameraMode() {
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast('Camera API is not supported in this browser. Try uploading a photo.', 'error');
      return;
    }

    this.showOverlay(true, 'Requesting Camera Access...', 'Stand 1.5–2 meters back so your shoulders and torso are clearly visible.');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      this.cameraStream = stream;
      this.videoEl.srcObject = stream;
      await this.videoEl.play();
      this.sourceMode = 'camera';
      this.smoothedLandmarks = null;
      this.showOverlay(false);
      this.updateModeButtons();
      this.resizeCanvasToContainer(this.videoEl.videoWidth || 960, this.videoEl.videoHeight || 720);
      showToast('Live AR Mirror active!', 'success');
    } catch (err) {
      console.error('Camera start failed:', err);
      this.showOverlay(true, 'Camera Access Unavailable', 'Permission was denied or no webcam was found. Switch to Studio Models or upload a photo.', false);
    }
  }

  stopCamera() {
    if (this.cameraStream) {
      this.cameraStream.getTracks().forEach(t => t.stop());
      this.cameraStream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
  }

  stopCameraAndUseModel() {
    this.stopCamera();
    this.showOverlay(false);
    this.sourceMode = 'model';
    this.updateModeButtons();
    this.loadInitialStudioModel();
  }

  showOverlay(visible, title = '', msg = '', showSpinner = true) {
    if (!this.stageOverlay) return;
    this.stageOverlay.classList.toggle('d-none', !visible);
    this.stageOverlay.classList.toggle('d-flex', visible);
    if (this.overlayTitle) this.overlayTitle.textContent = title;
    if (this.overlayMsg) this.overlayMsg.textContent = msg;
    if (this.overlaySpinner) this.overlaySpinner.classList.toggle('d-none', !showSpinner);
  }

  updateModeButtons() {
    const isCam = this.sourceMode === 'camera';
    this.cameraBtn?.classList.toggle('active', isCam);
    this.modelBtn?.classList.toggle('active', this.sourceMode === 'model');
    this.stopCamBtn?.classList.toggle('d-none', !isCam);
    this.presetsBar?.classList.toggle('d-none', isCam);
  }

  updateTrackingBadge(locked, customText = '') {
    if (!this.trackingBadge) return;
    if (locked) {
      this.trackingBadge.innerHTML = `<i class="bi bi-check-circle-fill text-success me-1"></i> ${customText || 'AR Pose Locked'}`;
    } else {
      this.trackingBadge.innerHTML = `<i class="bi bi-arrows-move text-warning me-1"></i> ${customText || 'Manual Fit Fallback'}`;
    }
  }

  resizeCanvasToContainer(srcW, srcH) {
    // Keep crisp internal resolution around 720x860 or matching aspect ratio
    const maxW = 900;
    const maxH = 900;
    const ratio = Math.min(maxW / Math.max(1, srcW), maxH / Math.max(1, srcH));
    this.canvas.width = Math.max(480, Math.round(srcW * ratio));
    this.canvas.height = Math.max(540, Math.round(srcH * ratio));
  }

  getCutoutImage(product) {
    if (this.cutoutCache.has(product.id)) {
      return this.cutoutCache.get(product.id);
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const entry = { img, loaded: false };
    img.onload = () => { entry.loaded = true; };
    img.onerror = () => {
      if (product.image_url && img.src !== product.image_url) {
        img.src = product.image_url;
      }
    };
    img.src = product.cutout_url;
    this.cutoutCache.set(product.id, entry);
    return entry;
  }

  activateGarment(product, focusIt = true) {
    const slot = product.archetype;
    // Dresses replace tops & bottoms; tops/bottoms replace dress
    if (slot === 'dress') {
      this.activeLayers.delete('tops');
      this.activeLayers.delete('bottoms');
    } else if (slot === 'tops' || slot === 'bottoms') {
      this.activeLayers.delete('dress');
    }

    const defaultColor = product.colors?.[0]?.name || '';
    const defaultSize = product.sizes?.includes('M') ? 'M' : (product.sizes?.[0] || 'M');

    this.activeLayers.set(slot, {
      product,
      selectedColor: defaultColor,
      selectedSize: defaultSize,
      applyTint: false,
      adjust: {
        scale: 1.0,
        offsetX: 0,
        offsetY: 0,
        rotation: 0,
        opacity: 0.96,
      },
    });
    this.getCutoutImage(product);
    if (focusIt) {
      this.focusedProductId = product.id;
    }
  }

  getFocusedLayer() {
    for (const layer of this.activeLayers.values()) {
      if (layer.product.id === this.focusedProductId) return layer;
    }
    return null;
  }

  renderWardrobeList() {
    if (!this.wardrobeList) return;
    const filtered = this.catalog.filter(p => {
      const matchArch = this.filterArchetype === 'all' || p.archetype === this.filterArchetype;
      const q = this.searchQuery;
      const matchQ = !q || p.name.toLowerCase().includes(q) || p.brand.toLowerCase().includes(q) || p.archetype_label.toLowerCase().includes(q);
      return matchArch && matchQ;
    });

    if (!filtered.length) {
      this.wardrobeList.innerHTML = '<div class="text-center py-4 text-muted small">No matching garments found.</div>';
      return;
    }

    const activeIds = new Set(Array.from(this.activeLayers.values()).map(l => l.product.id));
    this.wardrobeList.innerHTML = filtered.map(p => {
      const isActive = activeIds.has(p.id);
      const isFocused = this.focusedProductId === p.id;
      return `
        <div class="ar-wardrobe-item p-2 rounded-3 mb-2 border d-flex align-items-center gap-2 overflow-hidden ${isActive ? 'border-warning bg-warning-subtle bg-opacity-10' : ''} ${isFocused ? 'shadow-sm border-2' : ''}" data-pid="${p.id}" style="cursor: pointer;">
          <img src="${p.cutout_url}" alt="${p.name}" class="rounded-2 bg-body-secondary object-fit-contain flex-shrink-0 p-1" style="width: 44px; height: 52px;">
          <div class="flex-grow-1 min-w-0 overflow-hidden">
            <div class="d-flex align-items-center gap-1">
              <span class="badge bg-secondary-subtle text-body font-monospace" style="font-size: 0.62rem;">${p.archetype_label}</span>
              ${isActive ? '<span class="badge bg-success font-monospace" style="font-size: 0.6rem;">ON</span>' : ''}
            </div>
            <div class="fw-semibold small text-truncate">${p.name}</div>
            <div class="small fw-bold text-sh-accent">₹${p.price.toFixed(0)}</div>
          </div>
          <button type="button" class="btn btn-sm ${isActive ? 'btn-outline-danger' : 'btn-dark'} rounded-pill px-2 py-1 ar-toggle-garment-btn flex-shrink-0" data-pid="${p.id}" title="${isActive ? 'Remove' : 'Try On'}">
            <i class="bi ${isActive ? 'bi-x-lg' : 'bi-plus-lg'}"></i>
          </button>
        </div>
      `;
    }).join('');

    this.wardrobeList.querySelectorAll('.ar-wardrobe-item').forEach(row => {
      row.addEventListener('click', (e) => {
        const pid = parseInt(row.dataset.pid, 10);
        const prod = this.catalogById.get(pid);
        if (!prod) return;
        const toggleBtn = e.target.closest('.ar-toggle-garment-btn');
        const currentlyActive = this.activeLayers.get(prod.archetype)?.product.id === pid;

        if (toggleBtn && currentlyActive) {
          this.activeLayers.delete(prod.archetype);
          if (this.focusedProductId === pid) {
            const first = Array.from(this.activeLayers.values())[0];
            this.focusedProductId = first ? first.product.id : null;
          }
        } else {
          this.activateGarment(prod, true);
        }
        this.renderWardrobeList();
        this.renderActiveLayers();
        this.renderInspector();
      });
    });
  }

  renderActiveLayers() {
    const count = this.activeLayers.size;
    if (this.activeLayersBadge) {
      this.activeLayersBadge.textContent = `${count} Active`;
    }
    if (this.addOutfitBtn) {
      this.addOutfitBtn.classList.toggle('d-none', count < 2);
    }
    if (!this.activeLayersList) return;

    if (count === 0) {
      this.activeLayersList.innerHTML = '<span class="small text-muted">No garment selected</span>';
      return;
    }

    const sorted = Array.from(this.activeLayers.values()).sort((a, b) => a.product.anchor_config.z_index - b.product.anchor_config.z_index);
    this.activeLayersList.innerHTML = sorted.map(l => {
      const p = l.product;
      const focused = p.id === this.focusedProductId;
      return `
        <span class="badge ${focused ? 'bg-dark text-warning border border-warning' : 'bg-body-secondary text-body border'} d-inline-flex align-items-center gap-1 py-1 px-2 ar-layer-chip" data-pid="${p.id}" style="cursor: pointer;">
          <span>${p.archetype_label}: ${p.name.slice(0, 16)}${p.name.length > 16 ? '…' : ''}</span>
          <i class="bi bi-x-circle ms-1 text-danger ar-remove-chip" data-arch="${p.archetype}"></i>
        </span>
      `;
    }).join('');

    this.activeLayersList.querySelectorAll('.ar-layer-chip').forEach(chip => {
      chip.addEventListener('click', (e) => {
        const remove = e.target.closest('.ar-remove-chip');
        if (remove) {
          this.activeLayers.delete(remove.dataset.arch);
          if (this.focusedProductId === parseInt(chip.dataset.pid, 10)) {
            const first = Array.from(this.activeLayers.values())[0];
            this.focusedProductId = first ? first.product.id : null;
          }
        } else {
          this.focusedProductId = parseInt(chip.dataset.pid, 10);
        }
        this.renderWardrobeList();
        this.renderActiveLayers();
        this.renderInspector();
      });
    });
  }

  renderInspector() {
    const layer = this.getFocusedLayer();
    if (!layer) {
      this.noFocusMsg?.classList.remove('d-none');
      this.focusDetails?.classList.add('d-none');
      return;
    }

    this.noFocusMsg?.classList.add('d-none');
    this.focusDetails?.classList.remove('d-none');

    const p = layer.product;
    this.focusArchetype.textContent = p.archetype_label;
    this.focusThumb.src = p.cutout_url;
    this.focusBrand.textContent = p.brand;
    this.focusTitle.textContent = p.name;
    this.focusPrice.textContent = `₹${p.price.toFixed(0)}`;
    this.focusDetailLink.href = p.detail_url;

    // Render size pills
    this.sizePills.innerHTML = (p.sizes || []).map(sz => {
      const sel = sz === layer.selectedSize;
      return `<button type="button" class="btn btn-sm ${sel ? 'btn-dark text-white' : 'btn-outline-secondary'} font-monospace ar-size-btn" data-size="${sz}">${sz}</button>`;
    }).join('');

    this.sizePills.querySelectorAll('.ar-size-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        layer.selectedSize = btn.dataset.size;
        this.renderInspector();
      });
    });

    const factor = SIZE_SCALE_FACTORS[layer.selectedSize] || 1.0;
    let fitText = 'Standard Fit';
    if (factor < 0.96) fitText = 'Slimmer Drape';
    else if (factor > 1.04) fitText = 'Relaxed / Oversized';
    this.sizeFitLabel.textContent = `${layer.selectedSize} • ${fitText}`;

    // Render color swatches
    this.selectedColorName.textContent = layer.selectedColor || 'Default';
    this.colorSwatches.innerHTML = (p.colors || []).map(c => {
      const sel = c.name === layer.selectedColor;
      return `<button type="button" class="rounded-circle border ${sel ? 'border-dark border-3 shadow-sm' : 'border-secondary'} ar-color-btn" data-color="${c.name}" title="${c.name}" style="width: 26px; height: 26px; background-color: ${c.code};"></button>`;
    }).join('');

    this.colorSwatches.querySelectorAll('.ar-color-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        layer.selectedColor = btn.dataset.color;
        this.renderInspector();
      });
    });

    if (this.colorTintToggle) {
      this.colorTintToggle.checked = !!layer.applyTint;
    }

    this.syncCalibrationUI(layer);
  }

  syncCalibrationUI(layer) {
    if (!layer) return;
    const a = layer.adjust;
    if (this.ctrlScale) this.ctrlScale.value = a.scale;
    if (this.ctrlY) this.ctrlY.value = a.offsetY;
    if (this.ctrlX) this.ctrlX.value = a.offsetX;
    if (this.ctrlRot) this.ctrlRot.value = a.rotation;
    if (this.ctrlOpacity) this.ctrlOpacity.value = a.opacity;

    if (this.valScale) this.valScale.textContent = `${Math.round(a.scale * 100)}%`;
    if (this.valY) this.valY.textContent = `${a.offsetY} px`;
    if (this.valX) this.valX.textContent = `${a.offsetX} px`;
    if (this.valRot) this.valRot.textContent = `${a.rotation}°`;
    if (this.valOpacity) this.valOpacity.textContent = `${Math.round(a.opacity * 100)}%`;
  }

  startRenderLoop() {
    const tick = () => {
      this.renderFrame();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  renderFrame() {
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const ctx = this.ctx;

    ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = '#0f1115';
    ctx.fillRect(0, 0, cw, ch);

    let drawBox = { x: 0, y: 0, w: cw, h: ch };

    if (this.sourceMode === 'camera' && this.videoEl.readyState >= 2) {
      const vw = this.videoEl.videoWidth || cw;
      const vh = this.videoEl.videoHeight || ch;
      if (this.canvas.width !== vw || this.canvas.height !== vh) {
        this.resizeCanvasToContainer(vw, vh);
      }

      // Live pose detection on video frame
      if (this.poseReady && this.videoLandmarker && this.videoEl.currentTime !== this.lastPoseTimestamp) {
        this.lastPoseTimestamp = this.videoEl.currentTime;
        try {
          const res = this.videoLandmarker.detectForVideo(this.videoEl, performance.now());
          if (res?.landmarks?.length > 0) {
            this.smoothUpdateLandmarks(res.landmarks[0]);
            this.updateTrackingBadge(true, 'Live AR Pose Locked');
          } else {
            this.updateTrackingBadge(false, 'Step back into frame');
          }
        } catch (_) {}
      }

      ctx.save();
      if (this.mirrorCamera) {
        ctx.translate(this.canvas.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(this.videoEl, 0, 0, this.canvas.width, this.canvas.height);
      ctx.restore();
      drawBox = { x: 0, y: 0, w: this.canvas.width, h: this.canvas.height };
    } else if (this.currentImage) {
      // Fit static photo cleanly with letterbox/pillarbox preservation
      const iw = this.currentImage.naturalWidth;
      const ih = this.currentImage.naturalHeight;
      const scale = Math.min(cw / iw, ch / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      const dx = (cw - dw) / 2;
      const dy = (ch - dh) / 2;
      drawBox = { x: dx, y: dy, w: dw, h: dh };

      ctx.save();
      if (this.mirrorCamera && this.sourceMode !== 'model') {
        ctx.translate(cw, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(this.currentImage, dx, dy, dw, dh);
      ctx.restore();
    }

    // Convert normalized landmarks into canvas pixel coordinates
    const pts = this.getCanvasPoints(drawBox);

    // Snapshot raw person frame so we can composite head/chin/neck cleanly in front of collars
    const layers = Array.from(this.activeLayers.values()).sort(
      (a, b) => a.product.anchor_config.z_index - b.product.anchor_config.z_index
    );
    const hasUpperBodyLayer = layers.some(l => ['tops', 'outerwear', 'dress'].includes(l.product.archetype));
    if (hasUpperBodyLayer && pts && pts[0]) {
      this.bgSnapshotCanvas.width = cw;
      this.bgSnapshotCanvas.height = ch;
      this.bgSnapshotCanvas.getContext('2d').drawImage(this.canvas, 0, 0);
    }

    // Render all active garment layers sorted by z_index
    for (const layer of layers) {
      this.drawGarmentLayer(ctx, layer, pts, drawBox);
    }

    // Composite wearer's head, jaw & upper neck in front of collar openings so clothing looks worn
    if (hasUpperBodyLayer && pts && pts[0]) {
      this.drawNeckHeadOcclusion(ctx, pts);
    }

    // Optional AR body mesh overlay (drawn on top when toggled)
    if (this.showSkeleton && pts) {
      this.drawSkeletonOverlay(ctx, pts);
    }
  }

  drawNeckHeadOcclusion(ctx, pts) {
    const nose = pts[0];
    const leftEar = pts[7];
    const rightEar = pts[8];
    const mLeft = pts[9];
    const mRight = pts[10];
    const s1 = pts[11];
    const s2 = pts[12];
    if (!nose || !s1 || !s2) return;

    const shoulderW = Math.max(40, Math.hypot(s2.x - s1.x, s2.y - s1.y));
    const shoulderMidY = (s1.y + s2.y) / 2;
    const headWidth = (leftEar && rightEar && leftEar.v > 0.25 && rightEar.v > 0.25)
      ? Math.max(shoulderW * 0.42, Math.hypot(rightEar.x - leftEar.x, rightEar.y - leftEar.y) * 1.22)
      : shoulderW * 0.48;
    const mouthY = (mLeft && mRight) ? (mLeft.y + mRight.y) / 2 : (nose.y + headWidth * 0.24);
    const chinY = mouthY + (mouthY - nose.y) * 0.95;
    const neckBottomY = Math.min(shoulderMidY - shoulderW * 0.02, chinY + shoulderW * 0.16);
    const headTopY = Math.max(0, nose.y - headWidth * 0.95);
    const neckHalfW = headWidth * 0.34;

    ctx.save();
    // Draw smooth head + neck silhouette from raw frame snapshot
    ctx.beginPath();
    // Upper head oval
    ctx.ellipse(nose.x, (headTopY + chinY) * 0.48, headWidth * 0.58, Math.max(20, (chinY - headTopY) * 0.62), 0, Math.PI, Math.PI * 2);
    // Taper down along jawline and neck to collarbone
    ctx.lineTo(nose.x + neckHalfW, neckBottomY);
    ctx.quadraticCurveTo(nose.x, neckBottomY + shoulderW * 0.06, nose.x - neckHalfW, neckBottomY);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(this.bgSnapshotCanvas, 0, 0);
    ctx.restore();
  }

  smoothUpdateLandmarks(raw) {
    if (!this.smoothedLandmarks) {
      this.smoothedLandmarks = raw.map(p => ({ ...p }));
      return;
    }
    const alpha = 0.36;
    for (let i = 0; i < raw.length; i++) {
      this.smoothedLandmarks[i].x = this.smoothedLandmarks[i].x * (1 - alpha) + raw[i].x * alpha;
      this.smoothedLandmarks[i].y = this.smoothedLandmarks[i].y * (1 - alpha) + raw[i].y * alpha;
      this.smoothedLandmarks[i].visibility = raw[i].visibility;
    }
  }

  getCanvasPoints(drawBox) {
    if (!this.smoothedLandmarks) return null;
    const isMirrored = this.mirrorCamera && this.sourceMode !== 'model';
    return this.smoothedLandmarks.map(lm => ({
      x: drawBox.x + (isMirrored ? (1 - lm.x) : lm.x) * drawBox.w,
      y: drawBox.y + lm.y * drawBox.h,
      v: lm.visibility ?? 1.0,
    }));
  }

  drawSkeletonOverlay(ctx, pts) {
    ctx.save();
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.78)';
    ctx.lineWidth = 2.5;
    for (const [a, b] of POSE_CONNECTIONS) {
      const pa = pts[a];
      const pb = pts[b];
      if (!pa || !pb || pa.v < 0.35 || pb.v < 0.35) continue;
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
    }
    ctx.fillStyle = '#38bdf8';
    [11, 12, 23, 24, 25, 26, 27, 28].forEach(idx => {
      const p = pts[idx];
      if (p && p.v >= 0.35) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    ctx.restore();
  }

  computeGarmentTransform(layer, pts, drawBox, imgAspect = 1.15) {
    const p = layer.product;
    const cfg = p.anchor_config;
    const sizeFactor = SIZE_SCALE_FACTORS[layer.selectedSize] || 1.0;
    const adj = layer.adjust;
    const totalScale = sizeFactor * adj.scale;
    const shoulderRatio = cfg.shoulder_y_ratio ?? 0.15;

    // Fallback placement when pose landmarks aren't detected
    if (!pts || !pts[11] || !pts[12]) {
      const baseW = drawBox.w * 0.48 * totalScale;
      const baseH = baseW * imgAspect;
      let cx = drawBox.x + drawBox.w * 0.5;
      let topY = drawBox.y + drawBox.h * 0.22;
      if (cfg.anchor === 'legs') topY = drawBox.y + drawBox.h * 0.45;
      if (cfg.anchor === 'feet') topY = drawBox.y + drawBox.h * 0.78;
      if (cfg.anchor === 'waist') topY = drawBox.y + drawBox.h * 0.48;
      return {
        cx: cx + adj.offsetX,
        topY: topY + adj.offsetY,
        width: baseW,
        height: baseH,
        angle: (adj.rotation * Math.PI) / 180,
      };
    }

    const s1 = pts[11];
    const s2 = pts[12];
    const leftSh = s1.x < s2.x ? s1 : s2;
    const rightSh = s1.x < s2.x ? s2 : s1;
    const shoulderMid = { x: (leftSh.x + rightSh.x) / 2, y: (leftSh.y + rightSh.y) / 2 };
    const shoulderW = Math.max(40, Math.hypot(rightSh.x - leftSh.x, rightSh.y - leftSh.y));
    const shoulderAngle = Math.atan2(rightSh.y - leftSh.y, rightSh.x - leftSh.x);

    const h1 = pts[23];
    const h2 = pts[24];
    const hipsVisible = h1 && h2 && h1.v > 0.35 && h2.v > 0.35;
    const leftHip = hipsVisible ? (h1.x < h2.x ? h1 : h2) : null;
    const rightHip = hipsVisible ? (h1.x < h2.x ? h2 : h1) : null;
    const hipMid = hipsVisible
      ? { x: (leftHip.x + rightHip.x) / 2, y: (leftHip.y + rightHip.y) / 2 }
      : { x: shoulderMid.x, y: shoulderMid.y + shoulderW * 1.48 };
    const hipW = hipsVisible
      ? Math.max(shoulderW * 0.68, Math.hypot(rightHip.x - leftHip.x, rightHip.y - leftHip.y))
      : shoulderW * 0.86;
    const torsoH = Math.max(shoulderW * 0.9, Math.hypot(hipMid.x - shoulderMid.x, hipMid.y - shoulderMid.y));

    const k1 = pts[25];
    const k2 = pts[26];
    const kneesVisible = k1 && k2 && k1.v > 0.3 && k2.v > 0.3;
    const kneeMid = kneesVisible
      ? { x: (k1.x + k2.x) / 2, y: (k1.y + k2.y) / 2 }
      : { x: hipMid.x, y: hipMid.y + torsoH * 0.95 };

    const a1 = pts[27];
    const a2 = pts[28];
    const anklesVisible = a1 && a2 && a1.v > 0.28 && a2.v > 0.28;
    const ankleMid = anklesVisible
      ? { x: (a1.x + a2.x) / 2, y: (a1.y + a2.y) / 2 }
      : { x: hipMid.x, y: hipMid.y + torsoH * 1.75 };

    let cx = shoulderMid.x;
    let topY = shoulderMid.y;
    let drawW = shoulderW * cfg.width_ratio * totalScale;
    let drawH = drawW * imgAspect;
    let angle = shoulderAngle;

    if (cfg.anchor === 'full_body') {
      drawW = Math.max(shoulderW, hipW * 1.1) * cfg.width_ratio * totalScale;
      const bodySpan = anklesVisible
        ? Math.hypot(ankleMid.x - shoulderMid.x, ankleMid.y - shoulderMid.y) * 0.88
        : Math.hypot(kneeMid.x - shoulderMid.x, kneeMid.y - shoulderMid.y) * 1.25;
      const naturalH = drawW * imgAspect;
      drawH = (bodySpan * cfg.height_ratio * totalScale) * 0.45 + naturalH * 0.55;
      topY = shoulderMid.y - drawH * shoulderRatio;
    } else if (cfg.anchor === 'legs') {
      cx = hipMid.x;
      drawW = Math.max(hipW * cfg.width_ratio, shoulderW * 0.92) * totalScale;
      const legSpan = Math.hypot(ankleMid.x - hipMid.x, ankleMid.y - hipMid.y);
      const naturalH = drawW * imgAspect;
      drawH = (legSpan * cfg.height_ratio * totalScale) * 0.45 + naturalH * 0.55;
      topY = hipMid.y - drawH * shoulderRatio;
      if (hipsVisible) {
        angle = Math.atan2(rightHip.y - leftHip.y, rightHip.x - leftHip.x);
      }
    } else if (cfg.anchor === 'feet') {
      cx = ankleMid.x;
      drawW = hipW * cfg.width_ratio * totalScale;
      drawH = drawW * imgAspect;
      topY = ankleMid.y - drawH * shoulderRatio;
      angle = 0;
    } else if (cfg.anchor === 'waist') {
      cx = hipMid.x;
      drawW = hipW * cfg.width_ratio * totalScale;
      drawH = drawW * imgAspect;
      topY = hipMid.y - drawH * 0.5;
      if (hipsVisible) {
        angle = Math.atan2(rightHip.y - leftHip.y, rightHip.x - leftHip.x);
      }
    } else {
      // Torso (tops, outerwear): anchor garment shoulder seam directly onto shoulderMid!
      // Preserve natural garment aspect ratio so collar/shoulder seams stay true.
      const naturalH = drawW * imgAspect;
      drawH = hipsVisible ? (torsoH * cfg.height_ratio * totalScale * 0.35 + naturalH * 0.65) : naturalH;
      // Lift slightly above shoulder joint to collarbone surface
      const collarLift = shoulderW * 0.05;
      topY = (shoulderMid.y - collarLift) - drawH * shoulderRatio;
    }

    const waistScale = (cfg.anchor === 'torso' && hipsVisible)
      ? Math.max(0.84, Math.min(1.08, (hipW / Math.max(1, shoulderW)) * 1.12))
      : 1.0;

    return {
      cx: cx + adj.offsetX,
      topY: topY + adj.offsetY,
      width: drawW,
      height: drawH,
      waistScale,
      angle: angle + (adj.rotation * Math.PI) / 180,
    };
  }

  drawTaperedSource(ctx, source, srcW, srcH, dstW, dstH, waistScale) {
    if (Math.abs(waistScale - 1.0) < 0.02) {
      ctx.drawImage(source, 0, 0, srcW, srcH, -dstW / 2, 0, dstW, dstH);
      return;
    }
    const strips = 12;
    const sStep = srcH / strips;
    const dStep = dstH / strips;
    for (let i = 0; i < strips; i++) {
      const progress = (i + 0.5) / strips;
      // Smoothly taper below chest (progress > 0.25) toward waistScale
      const t = Math.max(0, (progress - 0.25) / 0.75);
      const wScale = 1.0 + (waistScale - 1.0) * t;
      const stripW = dstW * wScale;
      ctx.drawImage(
        source,
        0, i * sStep, srcW, sStep + 0.8,
        -stripW / 2, i * dStep, stripW, dStep + 0.8
      );
    }
  }

  drawGarmentLayer(ctx, layer, pts, drawBox) {
    const entry = this.getCutoutImage(layer.product);
    if (!entry.loaded) return;

    const img = entry.img;
    const imgAspect = img.naturalHeight / Math.max(1, img.naturalWidth);
    const t = this.computeGarmentTransform(layer, pts, drawBox, imgAspect);
    const drawH = t.height || (t.width * imgAspect);
    const waistScale = t.waistScale ?? 1.0;

    ctx.save();
    ctx.globalAlpha = layer.adjust.opacity;
    ctx.shadowColor = 'rgba(0, 0, 0, 0.34)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;

    ctx.translate(t.cx, t.topY);
    ctx.rotate(t.angle);

    if (layer.applyTint && layer.selectedColor) {
      const colorObj = layer.product.colors.find(c => c.name === layer.selectedColor);
      if (colorObj?.code) {
        const tw = Math.max(1, Math.round(t.width));
        const th = Math.max(1, Math.round(drawH));
        this.tintCanvas.width = tw;
        this.tintCanvas.height = th;
        const tctx = this.tintCanvas.getContext('2d');
        tctx.clearRect(0, 0, tw, th);
        tctx.drawImage(img, 0, 0, tw, th);
        tctx.globalCompositeOperation = 'source-atop';
        tctx.fillStyle = colorObj.code;
        tctx.globalAlpha = 0.28;
        tctx.fillRect(0, 0, tw, th);
        tctx.globalCompositeOperation = 'source-over';
        this.drawTaperedSource(ctx, this.tintCanvas, tw, th, t.width, drawH, waistScale);
        ctx.restore();
        return;
      }
    }

    this.drawTaperedSource(ctx, img, img.naturalWidth, img.naturalHeight, t.width, drawH, waistScale);
    ctx.restore();
  }

  async runGeminiAITryOn() {
    if (!this.activeLayers.size) {
      showToast('Select at least one garment first.', 'info');
      return;
    }

    // Grab raw person frame (before 2D garment overlay)
    const rawCanvas = document.createElement('canvas');
    rawCanvas.width = this.canvas.width;
    rawCanvas.height = this.canvas.height;
    const rctx = rawCanvas.getContext('2d');
    if (this.sourceMode === 'camera' && this.videoEl.readyState >= 2) {
      if (this.mirrorCamera) {
        rctx.translate(rawCanvas.width, 0);
        rctx.scale(-1, 1);
      }
      rctx.drawImage(this.videoEl, 0, 0, rawCanvas.width, rawCanvas.height);
    } else if (this.bgSnapshotCanvas.width > 0) {
      rctx.drawImage(this.bgSnapshotCanvas, 0, 0);
    } else if (this.currentImage) {
      rctx.drawImage(this.currentImage, 0, 0, rawCanvas.width, rawCanvas.height);
    } else {
      rctx.drawImage(this.canvas, 0, 0);
    }

    const personDataUrl = rawCanvas.toDataURL('image/jpeg', 0.88);
    const focused = this.getFocusedLayer();
    const pids = Array.from(this.activeLayers.values()).map(l => l.product.id);

    if (this.geminiBtn) {
      this.geminiBtn.disabled = true;
      this.geminiBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Analyzing...';
    }

    try {
      const res = await fetch('/api/ar/gemini-tryon/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': csrftoken,
        },
        body: JSON.stringify({
          image: personDataUrl,
          product_ids: pids,
          size: focused?.selectedSize || 'M',
        }),
      });
      const data = await res.json();

      if (data.success && data.image_data_url) {
        this.stopCamera();
        this.loadPhotoSource(data.image_data_url, 'photo');
        // Add to captured looks strip too
        this.snapshotsSection?.classList.remove('d-none');
        const a = document.createElement('a');
        a.href = data.image_data_url;
        a.download = `stylehub-gemini-tryon-${Date.now()}.png`;
        a.className = 'd-inline-block rounded-3 overflow-hidden border border-info shadow-sm flex-shrink-0';
        a.innerHTML = `<img src="${data.image_data_url}" alt="Gemini Try-On" style="width: 78px; height: 96px; object-fit: cover;">`;
        this.snapshotsStrip?.prepend(a);

        if (this.geminiBox) {
          this.geminiBox.classList.remove('d-none');
          this.geminiTitle.textContent = `Gemini Photorealistic Try-On (${data.model})`;
          this.geminiText.textContent = 'Photorealistic AI try-on generated and saved to Captured Looks below.';
        }
        showToast('Gemini AI Try-On rendered!', 'success');
      } else {
        if (this.geminiBox) {
          this.geminiBox.classList.remove('d-none');
          this.geminiTitle.textContent = data.fit_advice ? 'Gemini Vision Fit Critique (Free-Tier Mode)' : 'Gemini AI Try-On Notice';
          const advicePart = data.fit_advice ? `${data.fit_advice} ` : '';
          this.geminiText.textContent = `${advicePart}[${data.error || 'Image generation unavailable'}]`;
        }
        showToast(data.fit_advice ? 'Gemini Fit Critique ready below!' : (data.error || 'Gemini Try-On unavailable.'), data.fit_advice ? 'info' : 'error');
      }
    } catch (err) {
      console.error('Gemini Try-On error:', err);
      showToast('Could not reach Gemini AI Try-On service.', 'error');
    } finally {
      if (this.geminiBtn) {
        this.geminiBtn.disabled = false;
        this.geminiBtn.innerHTML = '<i class="bi bi-stars me-1"></i> AI Fit &amp; Render';
      }
    }
  }

  captureSnapshot() {
    try {
      // Composite onto an offscreen canvas with subtle StyleHub Atelier badge
      const out = document.createElement('canvas');
      out.width = this.canvas.width;
      out.height = this.canvas.height;
      const octx = out.getContext('2d');
      octx.drawImage(this.canvas, 0, 0);

      // Subtle watermark pill in bottom-right corner
      const pad = 16;
      const label = 'StyleHub AR Studio';
      octx.font = '600 15px Inter, sans-serif';
      const tw = octx.measureText(label).width;
      octx.fillStyle = 'rgba(17, 24, 39, 0.78)';
      octx.beginPath();
      octx.roundRect(out.width - tw - 36, out.height - 42, tw + 24, 28, 14);
      octx.fill();
      octx.fillStyle = '#fbbf24';
      octx.fillText(label, out.width - tw - 24, out.height - 23);

      const dataUrl = out.toDataURL('image/png');
      this.snapshotsSection?.classList.remove('d-none');

      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `stylehub-ar-look-${Date.now()}.png`;
      a.className = 'd-inline-block rounded-3 overflow-hidden border shadow-sm flex-shrink-0 position-relative';
      a.title = 'Download AR Look';
      a.innerHTML = `<img src="${dataUrl}" alt="AR Look" style="width: 78px; height: 96px; object-fit: cover;">`;
      this.snapshotsStrip?.prepend(a);
      showToast('AR look captured! Click thumbnail below to download.', 'success');
    } catch (err) {
      console.error('Snapshot error:', err);
      showToast('Could not capture snapshot.', 'error');
    }
  }

  resolveVariantId(layer) {
    const p = layer.product;
    const exact = p.variants.find(v => v.color === layer.selectedColor && v.size === layer.selectedSize && v.in_stock);
    if (exact) return exact.id;
    const byColor = p.variants.find(v => v.color === layer.selectedColor && v.in_stock);
    if (byColor) return byColor.id;
    const bySize = p.variants.find(v => v.size === layer.selectedSize && v.in_stock);
    if (bySize) return bySize.id;
    return p.default_variant_id;
  }

  async addFocusedToBag() {
    const layer = this.getFocusedLayer();
    if (!layer) return;
    const variantId = this.resolveVariantId(layer);
    if (!variantId) {
      showToast('This item is currently out of stock.', 'error');
      return;
    }

    const fd = new FormData();
    fd.append('variant_id', variantId);
    fd.append('quantity', '1');

    try {
      const res = await fetch('/cart/api/add/', {
        method: 'POST',
        headers: {
          'X-CSRFToken': csrftoken,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: fd,
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message, 'success');
        const badge = document.getElementById('navbar-cart-count');
        if (badge) {
          badge.textContent = data.cart_count;
          badge.style.display = data.cart_count > 0 ? 'inline-flex' : 'none';
        }
        if (typeof window.openCartDrawer === 'function') {
          window.openCartDrawer();
        }
      } else {
        showToast(data.message || 'Could not add item to bag.', 'error');
      }
    } catch (err) {
      console.error('Add to bag error:', err);
      showToast('Could not add item to bag.', 'error');
    }
  }

  async addFullOutfitToBag() {
    const pids = Array.from(this.activeLayers.values()).map(l => l.product.id);
    if (!pids.length) return;
    try {
      const res = await fetch('/cart/api/bundle/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRFToken': csrftoken,
          'X-Requested-With': 'XMLHttpRequest',
        },
        body: JSON.stringify({ product_ids: pids }),
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message, 'success');
        if (typeof window.openCartDrawer === 'function') {
          window.openCartDrawer();
        }
      } else {
        showToast(data.message || 'Could not add outfit to bag.', 'error');
      }
    } catch (err) {
      console.error('Add outfit error:', err);
      showToast('Error adding AR outfit to bag.', 'error');
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  if (document.getElementById('ar-output-canvas')) {
    window.stylehubAR = new StyleHubARStudio();
  }
});
