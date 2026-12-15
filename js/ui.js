/* DOM integration: Collapsible Project Manager, Categorized Store, Inspector & Presets. */
import { GRID_SIZE, snap } from './config.js';
import {
  Component, Battery, Switch, PushButton, Resistor, LED, DCMotor, Potentiometer,
  Capacitor, CeramicCapacitor, NE555Timer, CD4511Decoder, AdderSubtractor74LS83,
  PocketCalculatorController, SevenSegmentDisplay, createComponent, setNextComponentId
} from './components.js';
import { Wire } from './wire.js';
import { fx } from './fx.js';
import { Simulator } from './physics.js';

const STORAGE_KEY = 'circuitlab_saved_circuits_v2';

const STORE_CATEGORIES = [
  {
    id: 'microcontrollers',
    title: 'Microcontrollers & Arduino',
    items: [
      { type: 'arduino-uno', title: 'Arduino Uno R3 · ATmega328P', sub: '31 wireable pins · C++ Sketch Editor · USB/VIN power' },
    ],
  },
  {
    id: 'power',
    title: 'Power & Switches',
    items: [
      { type: 'battery', title: '9V Battery', sub: 'Alkaline DC · 1–48V editable' },
      { type: 'psu', title: 'DC Power Supply', sub: 'Bench source · 0–60V regulated' },
      { type: 'switch', title: 'Toggle Switch', sub: 'SPST latching metal lever' },
      { type: 'pushbutton', title: 'Labeled Tactile Push Button', sub: 'Editable keycap label + keyboard shortcut' },
      { type: 'spdt', title: 'SPDT Slide Switch', sub: 'Single-pole double-throw' },
      { type: 'hv-generator', title: 'HV-Style Generator · MNA Demo', sub: 'Up to 6 / 12 / 24 V DC · 1 mA limit · simulated spark effect' },
    ],
  },
  {
    id: 'passives',
    title: 'Passives',
    items: [
      { type: 'resistor', title: 'Resistor (Custom)', sub: 'Editable Ω · 4-band color code' },
      { type: 'resistor-22', title: '22 Ω Resistor', sub: 'Red · Red · Black · Gold' },
      { type: 'resistor-100', title: '100 Ω Resistor', sub: 'Brown · Black · Brown · Gold' },
      { type: 'resistor-220', title: '220 Ω Resistor', sub: 'Red · Red · Brown · Gold' },
      { type: 'resistor-330', title: '330 Ω Resistor', sub: 'Orange · Orange · Brown · Gold' },
      { type: 'resistor-1k', title: '1 kΩ Resistor', sub: 'Brown · Black · Red · Gold' },
      { type: 'resistor-10k', title: '10 kΩ Resistor', sub: 'Brown · Black · Orange · Gold' },
      { type: 'resistor-47k', title: '47 kΩ Resistor', sub: 'Yellow · Violet · Orange · Gold' },
      { type: 'resistor-100k', title: '100 kΩ Resistor', sub: 'Brown · Black · Yellow · Gold' },
      { type: 'potentiometer', title: 'Potentiometer (10 kΩ)', sub: '3-pin rotary voltage divider' },
      { type: 'cap-10uf', title: '10 µF Electrolytic Cap', sub: 'Polarized radial aluminum' },
      { type: 'cap-47uf', title: '47 µF Electrolytic Cap', sub: 'Polarized radial aluminum' },
      { type: 'cap-100uf', title: '100 µF Electrolytic Cap', sub: 'Polarized radial aluminum' },
      { type: 'cap-1000uf', title: '1000 µF Electrolytic Cap', sub: 'High-capacity filter cap' },
      { type: 'cer-10nf', title: '10 nF Ceramic Disc', sub: 'Code 103 · non-polarized' },
      { type: 'cer-100nf', title: '100 nF Ceramic Disc', sub: 'Code 104 · decoupling cap' },
      { type: 'cer-1uf', title: '1 µF Ceramic Disc', sub: 'Code 105 · bypass cap' },
      { type: 'inductor', title: 'Copper Inductor (10 mH)', sub: 'Ferrite-core magnetic choke' },
    ],
  },
  {
    id: 'diodes',
    title: 'Diodes & LEDs',
    items: [
      { type: 'led-red', title: 'Red 3V LED', sub: 'Vf ≈ 2.0 V · 30 mA max' },
      { type: 'led-blue', title: 'Blue 3V LED', sub: 'Vf ≈ 3.0 V · 30 mA max' },
      { type: 'led-green', title: 'Green 3V LED', sub: 'Vf ≈ 2.2 V · 30 mA max' },
      { type: 'led-yellow', title: 'Yellow 3V LED', sub: 'Vf ≈ 2.1 V · 30 mA max' },
      { type: 'led-white', title: 'White 3V LED', sub: 'Vf ≈ 3.1 V · 30 mA max' },
      { type: 'led-orange', title: 'Warm-Orange 3V LED', sub: 'Vf ≈ 2.0 V · 30 mA max' },
      { type: 'rgb-led', title: 'RGB LED (Common Cathode)', sub: 'Additive color mixing' },
      { type: 'diode', title: '1N4007 Rectifier Diode', sub: 'Silicon · Vf ≈ 0.7 V' },
      { type: 'zener', title: '5.1V Zener Diode', sub: 'DO-35 glass · reverse clamp' },
    ],
  },
  {
    id: 'transistors',
    title: 'Transistors & MOSFETs',
    items: [
      { type: 'npn', title: 'BC547 NPN Transistor', sub: 'TO-92 · C / B / E · β 100' },
      { type: '2n2222', title: '2N2222 NPN Metal Can', sub: 'TO-18 · E / B / C · 800 mA' },
      { type: 'pnp', title: 'BC557 PNP Transistor', sub: 'TO-92 · E / B / C · β 100' },
      { type: 'mosfet', title: 'IRFZ44N N-MOSFET', sub: 'TO-220 · G / D / S · low RDS' },
      { type: 'pmosfet', title: 'IRF9540 P-MOSFET', sub: 'TO-220 · G / D / S · high-side' },
    ],
  },
  {
    id: 'ics',
    title: 'ICs & Timers',
    items: [
      { type: 'ne555', title: 'NE555 Timer (DIP-8)', sub: 'Astable / monostable oscillator' },
      { type: 'lm358', title: 'LM358 Dual Op-Amp', sub: 'DIP-8 · comparator & amp' },
      { type: '74hc00', title: '74HC00 Quad NAND', sub: 'DIP-14 · CMOS logic gates' },
      { type: 'cd4511', title: 'CD4511 BCD Decoder', sub: 'DIP-16 · BCD-to-seven-segment driver' },
      { type: '74ls83', title: '74LS83 4-Bit Adder / Subtractor ALU', sub: 'DIP-16 · Sum, carry and SUB mode' },
      { type: 'calc-mcu', title: 'CALC-ALU Pocket Calculator Controller', sub: 'Custom 24-pin model · 14 keys · dual BCD output' },
      { type: 'cd4017', title: 'CD4017 Decade Counter', sub: 'DIP-16 · Q0–Q9 LED sequencer' },
    ],
  },
  {
    id: 'sensors',
    title: 'Sensors, Outputs & Thermal',
    items: [
      { type: 'dcmotor', title: 'Toy DC Motor (FA-130)', sub: 'Propeller + rear terminals' },
      { type: 'buzzer', title: 'Active Piezo Buzzer', sub: '2.4 kHz tone · 3–12V DC' },
      { type: 'ldr', title: 'LDR Photoresistor', sub: 'Adjustable light sensor' },
      { type: 'thermistor', title: 'NTC Thermistor (10k)', sub: 'Adjustable temperature sensor' },
      { type: '7seg', title: '7-Segment Display', sub: 'Common cathode A–G LED' },
      { type: 'relay', title: 'SPDT Relay (5V Coil)', sub: 'Electromagnetic switch' },
      { type: 'voltmeter', title: 'Digital Voltmeter', sub: '10 MΩ parallel probe' },
      { type: 'ammeter', title: 'Digital Ammeter', sub: '5 mΩ series shunt' },
      { type: 'heatsink', title: 'Aluminum Heatsink', sub: 'TO-220 finned cooler' },
    ],
  },
];

export class App {
  constructor(WorkbenchClass) {
    this.simulator = new Simulator();
    this.inspectorEl = document.getElementById('inspector');
    this.deleteBtn = document.getElementById('btn-delete');
    this.rotateBtn = document.getElementById('btn-rotate');
    this.statusEl = document.getElementById('status');
    this.statusText = document.getElementById('status-text');
    this.zoomReadoutEl = document.getElementById('zoom-readout');
    this.readoutEl = null;

    this.workbench = new WorkbenchClass(document.getElementById('workbench-canvas'), this.simulator, {
      onSelectionChange: sel => this.onSelectionChange(sel),
      onStatusChange: st => this.onStatusChange(st),
      onViewChange: zoom => this.onViewChange(zoom),
    });

    this.bindSidebars();
    this.buildCategorizedStore();
    this.bindProjectManager();
    this.bindToolbar();
    this.bindArduinoIDE();
    this.onSelectionChange(null);

    // Load circuit from URL hash if shared link was opened
    this.tryLoadFromURLHash();

    setInterval(() => {
      const sel = this.workbench.selection;
      if (this.readoutEl && sel) this.readoutEl.textContent = sel.getReadout();
      this.refreshArduinoIDE();
    }, 120);
  }

  /* ---------- Right Sidebar: Categorized Accordion Store ---------- */
  buildCategorizedStore() {
    const storeEl = document.getElementById('component-store');
    const searchInput = document.getElementById('store-search');
    storeEl.innerHTML = '';

    let added = 0;

    STORE_CATEGORIES.forEach((cat, catIdx) => {
      const section = document.createElement('div');
      section.className = 'store-category' + (catIdx > 2 ? ' collapsed' : '');

      const header = document.createElement('button');
      header.type = 'button';
      header.className = 'store-cat-header';
      header.innerHTML = `
        <span>${cat.title}</span>
        <span class="store-cat-count">${cat.items.length}</span>
        <span class="store-cat-arrow">▼</span>
      `;
      header.addEventListener('click', () => section.classList.toggle('collapsed'));

      const body = document.createElement('div');
      body.className = 'store-cat-body';

      for (const item of cat.items) {
        const card = document.createElement('div');
        card.className = 'component-card';
        card.dataset.type = item.type;
        card.dataset.searchText = `${item.title} ${item.sub} ${cat.title}`.toLowerCase();

        const preview = document.createElement('canvas');
        preview.className = 'card-preview';
        preview.setAttribute('aria-hidden', 'true');

        const text = document.createElement('div');
        text.className = 'card-text';
        const title = document.createElement('div');
        title.className = 'card-title';
        title.textContent = item.title;
        const sub = document.createElement('div');
        sub.className = 'card-sub';
        sub.textContent = item.sub;

        text.append(title, sub);
        card.append(preview, text);
        body.appendChild(card);

        const comp = createComponent(item.type, 0, 0);
        if (comp) Component.drawPreview(preview, comp);

        card.addEventListener('dragstart', e => {
          e.dataTransfer.setData('text/plain', item.type);
          e.dataTransfer.effectAllowed = 'copy';
        });
        const place = () => {
          const off = (added++ % 6) * GRID_SIZE * 2;
          const center = this.workbench.screenToWorld(this.workbench.width / 2, this.workbench.height / 2);
          this.workbench.addComponent(item.type, center.x + off - 40, center.y + off - 40);
        };
        // Touch screens: a single tap places the part. Mouse: drag or double-click.
        const isTouch = () => window.matchMedia('(pointer: coarse)').matches;
        card.addEventListener('click', () => {
          if (!isTouch() && !this.compact.matches) return;
          place();
          if (this.compact.matches) this.closePanels();
          this.toast(`${item.title} added`);
        });
        card.addEventListener('dblclick', () => { if (!isTouch() && !this.compact.matches) place(); });
        card.draggable = !isTouch();
      }

      section.append(header, body);
      storeEl.appendChild(section);
    });

    searchInput?.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      storeEl.querySelectorAll('.store-category').forEach(section => {
        let visibleCount = 0;
        section.querySelectorAll('.component-card').forEach(card => {
          const match = !q || card.dataset.searchText.includes(q);
          card.style.display = match ? '' : 'none';
          if (match) visibleCount++;
        });
        section.style.display = visibleCount > 0 ? '' : 'none';
        if (q && visibleCount > 0) section.classList.remove('collapsed');
      });
    });
  }

  /* ---------- Side panels (desktop columns / phone sheets) & Viewport HUD ---------- */
  bindSidebars() {
    this.compact = window.matchMedia('(max-width: 960px), (max-height: 520px)');
    this.panels = [document.getElementById('left-sidebar'), document.getElementById('right-sidebar')];
    this.backdrop = document.getElementById('sidebar-backdrop');
    const toggleIds = { 'toggle-left-sidebar': 'left-sidebar', 'toggle-right-sidebar': 'right-sidebar' };

    // Capture phase + stopPropagation: exactly one handler ever toggles a panel.
    document.addEventListener('click', e => {
      const btn = e.target.closest?.('#toggle-left-sidebar, #toggle-right-sidebar, [data-panel], [data-close-panels], #sidebar-backdrop');
      if (!btn) return;
      e.stopPropagation();
      const id = btn.dataset.panel || toggleIds[btn.id];
      if (id) this.togglePanel(document.getElementById(id));
      else this.closePanels();
    }, true);

    document.querySelectorAll('[data-proxy]').forEach(btn => {
      btn.addEventListener('click', () => document.getElementById(btn.dataset.proxy)?.click());
    });
    window.addEventListener('keydown', e => { if (e.key === 'Escape') this.closePanels(); });
    this.compact.addEventListener('change', () => { this.closePanels(); this.syncPanelButtons(); });

    // Swipe a sheet down by its header to close it.
    for (const panel of this.panels) {
      const head = panel.querySelector('.sidebar-head');
      let startY = null;
      head.addEventListener('pointerdown', e => { startY = e.target.closest('button') ? null : e.clientY; if (startY !== null) head.setPointerCapture(e.pointerId); });
      head.addEventListener('pointerup', e => { if (startY !== null && e.clientY - startY > 50) this.closePanels(); startY = null; });
    }

    document.getElementById('btn-sound')?.addEventListener('click', e => {
      fx.sound.setMuted(!fx.sound.muted);
      e.currentTarget.textContent = fx.sound.muted ? '🔇' : '🔊';
      e.currentTarget.setAttribute('aria-pressed', String(!fx.sound.muted));
    });
    document.getElementById('btn-zoom-in')?.addEventListener('click', () => this.workbench.zoomBy(1.2));
    document.getElementById('btn-zoom-out')?.addEventListener('click', () => this.workbench.zoomBy(1 / 1.2));
    document.getElementById('btn-reset-view')?.addEventListener('click', () => this.workbench.fitView());
    this.zoomReadoutEl?.addEventListener('click', () => this.workbench.zoomBy(1 / this.workbench.zoom));
    this.syncPanelButtons();
  }

  togglePanel(panel) {
    if (this.compact.matches) {
      const open = !panel.classList.contains('open');
      this.closePanels();
      panel.classList.toggle('open', open);
      this.backdrop.classList.toggle('is-visible', open);
      document.activeElement?.blur();
    } else {
      panel.classList.toggle('collapsed');
    }
    this.syncPanelButtons();
  }

  closePanels() {
    this.panels.forEach(p => p.classList.remove('open'));
    this.backdrop.classList.remove('is-visible');
    document.activeElement?.blur();
    this.syncPanelButtons();
  }

  syncPanelButtons() {
    for (const [btnId, panel] of [['toggle-left-sidebar', this.panels[0]], ['toggle-right-sidebar', this.panels[1]]]) {
      const open = this.compact.matches ? panel.classList.contains('open') : !panel.classList.contains('collapsed');
      document.getElementById(btnId)?.setAttribute('aria-expanded', String(open));
    }
  }

  toast(text) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), 1600);
  }

  /** Called after a whole circuit is loaded: close sheets and show all of it. */
  showLoadedCircuit() {
    if (this.compact.matches) this.closePanels();
    this.workbench.fitView();
  }

  onViewChange(zoom) {
    if (this.zoomReadoutEl) {
      this.zoomReadoutEl.textContent = `${Math.round(zoom * 100)}%`;
    }
  }

  /* ---------- Left Sidebar: Project Manager (Save / Load / Export / Share) ---------- */
  serializeCircuit(name = 'Untitled Circuit') {
    return {
      version: 2,
      name,
      timestamp: Date.now(),
      components: this.simulator.components.map(c => ({
        id: c.id,
        type: c.type,
        x: c.x,
        y: c.y,
        rotation: c.rotation,
        props: c.serializeProps(),
      })),
      wires: this.simulator.wires.map(w => ({
        fromId: w.fromComp.id,
        fromTerm: w.fromTerm,
        toId: w.toComp.id,
        toTerm: w.toTerm,
        waypoints: w.waypoints,
        color: w.color,
      })),
    };
  }

  loadCircuitData(data) {
    if (!data || !Array.isArray(data.components)) return false;
    this.workbench.clearAll();
    const idMap = new Map();
    let maxId = 0;

    for (const item of data.components) {
      const comp = createComponent(item.type, item.x, item.y);
      if (!comp) continue;
      comp.id = item.id;
      maxId = Math.max(maxId, item.id);
      comp.rotation = item.rotation || 0;
      if (item.props) comp.deserializeProps(item.props);
      this.simulator.addComponent(comp);
      idMap.set(item.id, comp);
    }
    setNextComponentId(maxId + 1);

    for (const w of data.wires || []) {
      const cA = idMap.get(w.fromId);
      const cB = idMap.get(w.toId);
      if (!cA || !cB) continue;
      this.simulator.addWire(new Wire(cA, w.fromTerm, cB, w.toTerm, w.waypoints || [], w.color));
    }

    this.showLoadedCircuit();
    return true;
  }

  getSavedCircuits() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    } catch {
      return [];
    }
  }

  setSavedCircuits(list) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  }

  renderSavedList() {
    const listEl = document.getElementById('saved-list');
    if (!listEl) return;
    const saved = this.getSavedCircuits();
    listEl.innerHTML = '';

    if (saved.length === 0) {
      listEl.innerHTML = '<div class="pm-item-meta">No saved circuits yet.</div>';
      return;
    }

    saved.forEach((entry, idx) => {
      const row = document.createElement('div');
      row.className = 'pm-item';

      const info = document.createElement('div');
      info.className = 'pm-item-info';
      const dateStr = new Date(entry.timestamp || Date.now()).toLocaleDateString();
      info.innerHTML = `
        <div class="pm-item-title">${entry.name}</div>
        <div class="pm-item-meta">${entry.components.length} parts · ${dateStr}</div>
      `;
      info.addEventListener('click', () => this.loadCircuitData(entry));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'pm-item-del';
      delBtn.title = 'Delete saved circuit';
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', () => {
        const next = this.getSavedCircuits();
        next.splice(idx, 1);
        this.setSavedCircuits(next);
        this.renderSavedList();
      });

      row.append(info, delBtn);
      listEl.appendChild(row);
    });
  }

  bindProjectManager() {
    const nameInput = document.getElementById('save-name');
    const feedbackEl = document.getElementById('share-feedback');
    const fileInput = document.getElementById('file-import-json');

    // Demo Presets
    const presetList = document.getElementById('preset-list');
    const presets = [
      { title: '💥 Capacitor Blast Lab', sub: 'Close a switch and watch it blow (sound on)', fn: () => this.loadBlastDemo() },
      { title: 'Arduino Uno R3 · Blink', sub: 'Powered over USB · D13/L LED toggles every 500ms', fn: () => this.loadArduinoDemo() },
      { title: 'LED & Toggle Switch', sub: 'Basic 9V DC loop', fn: () => this.loadDemo() },
      { title: 'FA-130 DC Motor + Speed Pot', sub: 'Motor & potentiometer drive', fn: () => this.loadMotorDemo() },
      { title: 'NE555 Astable LED Flasher', sub: '1 Hz square-wave oscillator', fn: () => this.load555Demo() },
      { title: 'Working Add/Subtract Calculator', sub: '74LS83 ALU + CD4511 BCD display', fn: () => this.loadCalculatorDemo() },
      { title: 'Pocket Calculator (0-9 Keypad + 2-Digit Display)', sub: '14 tactile keys · CALC-ALU · dual CD4511 displays', fn: () => this.loadPocketCalculatorDemo() },
    ];
    for (const p of presets) {
      const item = document.createElement('div');
      item.className = 'pm-item';
      item.innerHTML = `<div class="pm-item-info"><div class="pm-item-title">${p.title}</div><div class="pm-item-meta">${p.sub}</div></div>`;
      item.addEventListener('click', p.fn);
      presetList?.appendChild(item);
    }

    // Save to localStorage
    document.getElementById('btn-save-local')?.addEventListener('click', () => {
      const name = (nameInput.value || '').trim() || `Circuit #${this.getSavedCircuits().length + 1}`;
      const payload = this.serializeCircuit(name);
      const list = this.getSavedCircuits();
      list.unshift(payload);
      this.setSavedCircuits(list.slice(0, 25));
      nameInput.value = '';
      this.renderSavedList();
      this.toast('Circuit saved');
    });

    // Export .JSON file
    document.getElementById('btn-export-json')?.addEventListener('click', () => {
      const name = (nameInput.value || '').trim() || 'circuitlab-project';
      const json = JSON.stringify(this.serializeCircuit(name), null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    // Import .JSON file
    document.getElementById('btn-import-json')?.addEventListener('click', () => fileInput.click());
    fileInput?.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        this.loadCircuitData(parsed);
      } catch {
        alert('Invalid CircuitLab JSON file.');
      }
      fileInput.value = '';
    });

    // Share Link (#circuit=...)
    document.getElementById('btn-share-link')?.addEventListener('click', async () => {
      const payload = this.serializeCircuit((nameInput.value || '').trim() || 'Shared Circuit');
      const encoded = btoa(encodeURIComponent(JSON.stringify(payload)));
      const shareUrl = `${window.location.origin}${window.location.pathname}#circuit=${encoded}`;
      window.history.replaceState(null, '', `#circuit=${encoded}`);
      try {
        await navigator.clipboard.writeText(shareUrl);
        feedbackEl.textContent = '✓ Link copied to clipboard!';
      } catch {
        feedbackEl.textContent = '✓ URL updated in address bar!';
      }
      setTimeout(() => { feedbackEl.textContent = ''; }, 3000);
    });

    this.renderSavedList();
  }

  tryLoadFromURLHash() {
    const hash = window.location.hash || '';
    if (!hash.startsWith('#circuit=')) return;
    try {
      const raw = decodeURIComponent(atob(hash.slice('#circuit='.length)));
      const data = JSON.parse(raw);
      this.loadCircuitData(data);
    } catch {
      // Ignore malformed hash
    }
  }

  bindToolbar() {
    document.getElementById('btn-clear').addEventListener('click', () => {
      if (this.compact.matches && this.simulator.components.length && !confirm('Clear the whole workbench?')) return;
      this.workbench.clearAll();
    });
    this.deleteBtn.addEventListener('click', () => this.workbench.deleteSelected());
    document.getElementById('btn-demo').addEventListener('click', () => this.loadDemo());
    this.rotateBtn?.addEventListener('click', () => this.workbench.rotateSelected());
  }

  onStatusChange(st) {
    this.statusEl.dataset.state = st.state;
    this.statusText.textContent = st.text;
  }

  /* ---------- Arduino IDE: editor, compiler feedback & Serial Monitor ---------- */
  bindArduinoIDE() {
    const byId = id => document.getElementById(id);
    this.ide = {
      modal: byId('arduino-ide-modal'),
      code: byId('ide-code-input'),
      highlight: byId('ide-highlight-code'),
      highlightPane: byId('ide-highlight'),
      lineNumbers: byId('ide-line-numbers'),
      status: byId('ide-statusbar'),
      statusMessage: byId('ide-status-message'),
      serialPanel: byId('ide-serial-panel'),
      serialOutput: byId('ide-serial-output'),
      serialBaud: byId('ide-serial-baud'),
      examples: byId('ide-examples'),
      board: null,
      lastSerialRevision: -1,
    };
    const ide = this.ide;
    if (!ide.modal || !ide.code) return;

    byId('ide-close')?.addEventListener('click', () => this.closeArduinoIDE());
    ide.modal.querySelector('[data-ide-close]')?.addEventListener('click', () => this.closeArduinoIDE());
    byId('ide-verify')?.addEventListener('click', () => this.verifyArduinoSketch());
    byId('ide-upload')?.addEventListener('click', () => this.uploadArduinoSketch());
    byId('ide-serial-clear')?.addEventListener('click', () => {
      ide.board?.clearSerialMonitor?.();
      this.refreshArduinoIDE(true);
    });
    byId('ide-serial-toggle')?.addEventListener('click', () => {
      const collapsed = ide.serialPanel.classList.toggle('collapsed');
      byId('ide-serial-toggle').setAttribute('aria-expanded', String(!collapsed));
    });
    ide.code.addEventListener('input', () => {
      if (ide.board) ide.board.sketchCode = ide.code.value;
      this.renderArduinoCode();
      this.setArduinoIDEStatus('Editing sketch · Verify to check syntax.', 'idle');
    });
    ide.code.addEventListener('scroll', () => this.syncArduinoEditorScroll());
    ide.code.addEventListener('keydown', event => {
      if (event.key === 'Tab') {
        event.preventDefault();
        const start = ide.code.selectionStart, end = ide.code.selectionEnd;
        ide.code.setRangeText('  ', start, end, 'end');
        ide.code.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (event.key === 'Enter') {
        const before = ide.code.value.slice(0, ide.code.selectionStart);
        const currentLine = before.slice(before.lastIndexOf('\n') + 1);
        const indent = (currentLine.match(/^\s*/) || [''])[0];
        if (indent) {
          event.preventDefault();
          const start = ide.code.selectionStart, end = ide.code.selectionEnd;
          ide.code.setRangeText(`\n${indent}`, start, end, 'end');
          ide.code.dispatchEvent(new Event('input', { bubbles: true }));
        }
      } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        if (event.shiftKey) this.verifyArduinoSketch();
        else this.uploadArduinoSketch();
      }
    });
    ide.examples?.addEventListener('change', () => {
      const examples = this.getArduinoExamples();
      const source = examples[ide.examples.value];
      if (!source) return;
      ide.code.value = source;
      if (ide.board) ide.board.sketchCode = source;
      this.renderArduinoCode();
      this.setArduinoIDEStatus(`${ide.examples.options[ide.examples.selectedIndex].text} example loaded · Upload to run.`, 'idle');
      ide.code.focus();
    });
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape' && ide.modal.getAttribute('aria-hidden') === 'false') this.closeArduinoIDE();
    });

    // The workbench selects on the first click; the following double-click opens
    // the editor for the selected Arduino board (including a double-click on its MCU).
    document.getElementById('workbench-canvas')?.addEventListener('dblclick', () => {
      const selected = this.workbench.selection;
      if (selected?.type === 'arduino-uno') this.openArduinoIDE(selected);
    });
  }

  getArduinoExamples() {
    return {
      blink: `void setup() {\n  pinMode(13, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(13, HIGH);\n  delay(1000);\n  digitalWrite(13, LOW);\n  delay(1000);\n}`,
      button: `const int buttonPin = 2;\nconst int ledPin = 13;\n\nvoid setup() {\n  pinMode(buttonPin, INPUT_PULLUP);\n  pinMode(ledPin, OUTPUT);\n}\n\nvoid loop() {\n  if (digitalRead(buttonPin) == LOW) {\n    digitalWrite(ledPin, HIGH);\n  } else {\n    digitalWrite(ledPin, LOW);\n  }\n}`,
      potentiometer: `int sensorValue = 0;\n\nvoid setup() {\n  Serial.begin(9600);\n}\n\nvoid loop() {\n  sensorValue = analogRead(A0);\n  Serial.println(sensorValue);\n  delay(100);\n}`,
      pwm: `const int ledPin = 9;\nint brightness = 0;\nint fadeAmount = 5;\n\nvoid setup() {\n  pinMode(ledPin, OUTPUT);\n}\n\nvoid loop() {\n  analogWrite(ledPin, brightness);\n  brightness += fadeAmount;\n  if (brightness <= 0 || brightness >= 255) {\n    fadeAmount = -fadeAmount;\n  }\n  delay(30);\n}`,
      serial: `unsigned long counter = 0;\n\nvoid setup() {\n  Serial.begin(9600);\n  Serial.println("Hello from CircuitLab!");\n}\n\nvoid loop() {\n  Serial.print("Message number: ");\n  Serial.println(counter);\n  counter++;\n  delay(1000);\n}`,
    };
  }

  openArduinoIDE(board) {
    if (!board || board.type !== 'arduino-uno' || !this.ide?.modal) return;
    this.ide.board = board;
    const source = typeof board.sketchCode === 'string' ? board.sketchCode : this.getArduinoExamples().blink;
    this.ide.code.value = source;
    this.renderArduinoCode();
    this.ide.serialPanel?.classList.remove('collapsed');
    document.getElementById('ide-serial-toggle')?.setAttribute('aria-expanded', 'true');
    this.ide.modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('arduino-ide-open');
    this.ide.lastSerialRevision = -1;
    this.refreshArduinoIDE(true);
    const status = board.sketchRunning ? 'Sketch is running on the selected Arduino Uno.' : 'Ready · Edit your sketch, then Verify or Upload.';
    this.setArduinoIDEStatus(status, board.sketchRunning ? 'success' : 'idle');
    requestAnimationFrame(() => this.ide.code.focus());
  }

  closeArduinoIDE() {
    if (!this.ide?.modal) return;
    if (this.ide.board && this.ide.code) this.ide.board.sketchCode = this.ide.code.value;
    this.ide.modal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('arduino-ide-open');
  }

  setArduinoIDEStatus(message, state = 'idle') {
    if (!this.ide?.status) return;
    this.ide.status.dataset.state = state;
    this.ide.statusMessage.textContent = message;
  }

  renderArduinoCode() {
    const ide = this.ide;
    if (!ide?.code || !ide.highlight || !ide.lineNumbers) return;
    const source = ide.code.value;
    const escapeHTML = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const tokenPattern = /(\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#\s*[^\n]*|\b(?:void|int|long|float|double|bool|boolean|byte|char|short|unsigned|signed|const|volatile|return|if|else|for|while|break|continue)\b|\b(?:HIGH|LOW|OUTPUT|INPUT|INPUT_PULLUP|A0|A1|A2|A3|A4|A5|LED_BUILTIN|DEC|HEX)\b|\b(?:setup|loop|pinMode|digitalWrite|digitalRead|analogRead|analogWrite|delay|millis|micros|Serial|begin|print|println)\b|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b)/g;
    const chunks = [];
    let cursor = 0, match;
    while ((match = tokenPattern.exec(source))) {
      chunks.push(escapeHTML(source.slice(cursor, match.index)));
      const token = match[0];
      let cls = 'tok-keyword';
      if (token.startsWith('//') || token.startsWith('/*')) cls = 'tok-comment';
      else if (token.startsWith('"') || token.startsWith("'")) cls = 'tok-string';
      else if (token.startsWith('#')) cls = 'tok-preprocessor';
      else if (/^\d/.test(token)) cls = 'tok-number';
      else if (/^(HIGH|LOW|OUTPUT|INPUT|INPUT_PULLUP|A[0-5]|LED_BUILTIN|DEC|HEX)$/.test(token)) cls = 'tok-constant';
      else if (/^(setup|loop|pinMode|digitalWrite|digitalRead|analogRead|analogWrite|delay|millis|micros|Serial|begin|print|println)$/.test(token)) cls = 'tok-function';
      else if (/^(int|long|float|double|bool|boolean|byte|char|short|unsigned|signed)$/.test(token)) cls = 'tok-type';
      chunks.push(`<span class="${cls}">${escapeHTML(token)}</span>`);
      cursor = tokenPattern.lastIndex;
    }
    chunks.push(escapeHTML(source.slice(cursor)));
    ide.highlight.innerHTML = chunks.join('') + (source.endsWith('\n') ? ' ' : '');
    const lineCount = Math.max(1, source.split('\n').length);
    ide.lineNumbers.textContent = Array.from({ length: lineCount }, (_, i) => i + 1).join('\n');
    this.syncArduinoEditorScroll();
  }

  syncArduinoEditorScroll() {
    const ide = this.ide;
    if (!ide?.code || !ide.highlightPane || !ide.lineNumbers) return;
    const transform = `translate(${-ide.code.scrollLeft}px, ${-ide.code.scrollTop}px)`;
    ide.highlightPane.style.transform = transform;
    ide.lineNumbers.scrollTop = ide.code.scrollTop;
  }

  verifyArduinoSketch() {
    const board = this.ide?.board;
    if (!board) return;
    board.sketchCode = this.ide.code.value;
    const result = board.verifySketch(board.sketchCode);
    if (result.ok) this.setArduinoIDEStatus('✓ Verify successful · No syntax errors found.', 'success');
    else this.setArduinoIDEStatus(`Syntax error on line ${result.line}: ${result.message}`, 'error');
  }

  uploadArduinoSketch() {
    const board = this.ide?.board;
    if (!board) return;
    board.sketchCode = this.ide.code.value;
    const result = board.uploadSketch(board.sketchCode);
    if (result.ok) {
      this.setArduinoIDEStatus('→ Upload complete · Sketch running on Arduino Uno.', 'success');
      this.renderInspector(board);
      this.refreshArduinoIDE(true);
    } else {
      this.setArduinoIDEStatus(`${result.line ? `Line ${result.line}: ` : ''}${result.message || 'Upload failed.'}`, 'error');
    }
  }

  refreshArduinoIDE(force = false) {
    const ide = this.ide;
    if (!ide?.modal || ide.modal.getAttribute('aria-hidden') !== 'false' || !ide.board) return;
    const board = ide.board;
    const revision = Number(board._serialRevision) || 0;
    if (!force && revision === ide.lastSerialRevision) return;
    const output = board.serialOutput || '';
    if (ide.serialOutput.textContent !== output) {
      ide.serialOutput.textContent = output || 'Serial Monitor ready.';
      ide.serialOutput.scrollTop = ide.serialOutput.scrollHeight;
    }
    ide.serialBaud.textContent = `${board.serialBaud || 9600} baud`;
    ide.lastSerialRevision = revision;
    if (board._sketchRunner?.error) {
      const error = board._sketchRunner.error;
      this.setArduinoIDEStatus(`Runtime error on line ${error.line}: ${error.message}`, 'error');
    }
  }

  onSelectionChange(sel) {
    this.deleteBtn.disabled = !sel;
    if (this.rotateBtn) this.rotateBtn.disabled = !(sel instanceof Component);
    document.querySelectorAll('[data-proxy="btn-delete"]').forEach(b => { b.disabled = this.deleteBtn.disabled; });
    document.querySelectorAll('[data-proxy="btn-rotate"]').forEach(b => { b.disabled = !(sel instanceof Component); });
    this.inspectorEl.classList.toggle('has-selection', !!sel);
    document.querySelector('.app').classList.toggle('has-inspector', !!sel);
    this.renderInspector(sel);
  }

  /* ---------- Built-in Demo Presets ---------- */
  loadDemo() {
    const wb = this.workbench, sim = this.simulator;
    wb.clearAll();
    wb.resetView();
    const ox = snap(Math.max(60, (wb.width - 680) / 2));
    const oy = snap(Math.max(60, (wb.height - 420) / 2));
    const P = (x, y) => ({ x: x + ox, y: y + oy });

    const bat = sim.addComponent(new Battery(140 + ox, 220 + oy));
    const sw = sim.addComponent(new Switch(280 + ox, 100 + oy));
    const res = sim.addComponent(new Resistor(460 + ox, 100 + oy, 220));
    const led = sim.addComponent(new LED(600 + ox, 180 + oy, 'red'));

    sim.addWire(new Wire(bat, 1, sw, 0));
    sim.addWire(new Wire(sw, 1, res, 0));
    sim.addWire(new Wire(res, 1, led, 0, [P(540, 300), P(600, 300)]));
    sim.addWire(new Wire(led, 1, bat, 0, [P(620, 340), P(80, 340), P(80, 120), P(120, 120)]));
    wb.select(sw);
    this.showLoadedCircuit();
  }

  loadArduinoDemo() {
    const wb = this.workbench, sim = this.simulator;
    wb.clearAll();
    wb.resetView();
    const board = sim.addComponent(createComponent('arduino-uno', 0, 0));
    board.usbPlugged = true;
    board.blinkEnabled = true;
    board.resetMCU();
    wb.select(board);
    wb.fitView();
    this.showLoadedCircuit();
    this.toast('Arduino Uno powered by USB · D13 Blink is running');
  }

  loadBlastDemo() {
    const wb = this.workbench, sim = this.simulator;
    wb.clearAll();
    const bat = sim.addComponent(new Battery(120, 440));
    // Three branches, smallest to biggest; each capacitor is rated 6.3 V but fed 9 V.
    const rows = [
      new CeramicCapacitor(520, 120, 0.1),
      new Capacitor(520, 300, 47),
      new Capacitor(520, 500, 1000),
    ];
    rows.forEach((cap, i) => {
      const y = cap.y + 80;
      cap.ratedVoltage = 6.3;
      const sw = sim.addComponent(new Switch(300, cap.y - 20));
      sw.label = ['SMALL', 'MEDIUM', 'BIG'][i];
      sim.addComponent(cap);
      sim.addWire(new Wire(bat, 1, sw, 0, [{ x: 200, y: 360 }, { x: 200, y: sw.y }], '#e11d48'));
      sim.addWire(new Wire(sw, 1, cap, 0, [{ x: 420, y: sw.y }, { x: 420, y }, { x: cap.terminalPos(0).x, y }], '#2563eb'));
      sim.addWire(new Wire(cap, 1, bat, 0, [{ x: 600, y }, { x: 600, y: 620 }, { x: 60, y: 620 }, { x: 60, y: 360 }], '#475569'));
    });
    this.showLoadedCircuit();
    this.toast('Tap a switch: SMALL, MEDIUM or BIG');
  }

  loadMotorDemo() {
    const wb = this.workbench, sim = this.simulator;
    wb.clearAll();
    wb.resetView();
    const ox = snap(Math.max(80, (wb.width - 640) / 2));
    const oy = snap(Math.max(80, (wb.height - 380) / 2));
    const P = (x, y) => ({ x: x + ox, y: y + oy });

    const bat = sim.addComponent(new Battery(140 + ox, 200 + oy));
    const sw = sim.addComponent(new Switch(300 + ox, 100 + oy));
    sw.closed = true;
    const motor = sim.addComponent(new DCMotor(500 + ox, 180 + oy));

    sim.addWire(new Wire(bat, 1, sw, 0));
    sim.addWire(new Wire(sw, 1, motor, 0, [P(600, 100), P(600, 166)]));
    sim.addWire(new Wire(motor, 1, bat, 0, [P(600, 194), P(600, 300), P(80, 300), P(80, 100), P(120, 100)]));
    wb.select(motor);
    this.showLoadedCircuit();
  }

  load555Demo() {
    const wb = this.workbench, sim = this.simulator;
    wb.clearAll();
    wb.resetView();
    const ox = snap(Math.max(80, (wb.width - 740) / 2));
    const oy = snap(Math.max(80, (wb.height - 440) / 2));
    const P = (x, y) => ({ x: x + ox, y: y + oy });

    const bat = sim.addComponent(new Battery(120 + ox, 240 + oy));
    const timer = sim.addComponent(new NE555Timer(380 + ox, 220 + oy));
    const r1 = sim.addComponent(new Resistor(540 + ox, 120 + oy, 10000));
    const r2 = sim.addComponent(new Resistor(540 + ox, 220 + oy, 47000));
    const cap = sim.addComponent(new Capacitor(260 + ox, 340 + oy, 10));
    const rLed = sim.addComponent(new Resistor(200 + ox, 140 + oy, 330));
    const led = sim.addComponent(new LED(200 + ox, 60 + oy, 'green'));

    // Rails
    sim.addWire(new Wire(bat, 1, timer, 7, [P(140, 60), P(480, 60), P(480, 190)]));
    sim.addWire(new Wire(timer, 7, timer, 3, [P(460, 170), P(300, 170), P(300, 250)]));
    sim.addWire(new Wire(bat, 0, timer, 0, [P(100, 400), P(280, 400), P(280, 190)]));

    // Timing network (R1 -> DISCH -> R2 -> THRS/TRIG -> Cap -> GND)
    sim.addWire(new Wire(timer, 7, r1, 0, [P(460, 120)]));
    sim.addWire(new Wire(r1, 1, timer, 6, [P(620, 210)]));
    sim.addWire(new Wire(timer, 6, r2, 0, [P(460, 220)]));
    sim.addWire(new Wire(r2, 1, timer, 5, [P(620, 260), P(460, 260), P(460, 230)]));
    sim.addWire(new Wire(timer, 5, timer, 1, [P(460, 280), P(300, 280), P(300, 210)]));
    sim.addWire(new Wire(timer, 1, cap, 0, [P(248, 210)]));
    sim.addWire(new Wire(cap, 1, timer, 0, [P(272, 400), P(280, 400), P(280, 190)]));

    // Output LED
    sim.addWire(new Wire(timer, 2, rLed, 1, [P(280, 230), P(280, 140)]));
    sim.addWire(new Wire(rLed, 0, led, 0, [P(140, 140), P(200, 120)]));
    sim.addWire(new Wire(led, 1, timer, 0, [P(220, 190)]));
    wb.select(timer);
    this.showLoadedCircuit();
  }

  /* ---------- Digital calculator demo: 74LS83 ALU + CD4511 ---------- */
  loadCalculatorDemo() {
    const wb = this.workbench, sim = this.simulator;
    wb.clearAll();

    const add = component => sim.addComponent(component);
    const connect = (a, ta, b, tb, points = [], color = '#2563eb') =>
      sim.addWire(new Wire(a, ta, b, tb, points, color));
    const pt = (x, y) => ({ x, y });

    // The 74LS83 is a 5 V TTL family IC. The same 5 V rail is valid for CD4511B.
    // (Do not use a 9 V rail for a physical 74LS83.)
    const battery = add(new Battery(160, 1680));
    battery.voltage = 5;

    const alu = add(new AdderSubtractor74LS83(1280, 500));
    const decoder = add(new CD4511Decoder(1800, 500));
    const display = add(new SevenSegmentDisplay(2550, 500));

    // Four-bit toggle banks; default A=5 (0101), B=3 (0011), ADD selected -> 8.
    const yByBit = { 3: 240, 2: 360, 1: 480, 0: 600 };
    const aSwitches = {}, bSwitches = {}, aPulls = {}, bPulls = {};
    const aDefaults = { 3: false, 2: true, 1: false, 0: true };
    const bDefaults = { 3: false, 2: false, 1: true, 0: true };

    for (const bit of [3, 2, 1, 0]) {
      const y = yByBit[bit];
      const swA = new Switch(260, y);
      swA.label = `A${bit}`;
      swA.closed = aDefaults[bit];
      aSwitches[bit] = add(swA);
      aPulls[bit] = add(new Resistor(500, y, 10000));

      const swB = new Switch(580, y);
      swB.label = `B${bit}`;
      swB.closed = bDefaults[bit];
      bSwitches[bit] = add(swB);
      bPulls[bit] = add(new Resistor(820, y, 10000));
    }

    // SUB switch open = A+B; closed = A-B. Its pull-down guarantees ADD at reset.
    const subSwitch = new Switch(420, 820);
    subSwitch.label = 'SUB';
    subSwitch.closed = false;
    const sub = add(subSwitch);
    const subPull = add(new Resistor(660, 820, 10000));

    // +5 V feeds every switch input and both IC supply pins / CD4511 control pins.
    const powerTargets = [
      ...[3, 2, 1, 0].map(bit => [aSwitches[bit], 0]),
      ...[3, 2, 1, 0].map(bit => [bSwitches[bit], 0]),
      [sub, 0], [alu, 4], [decoder, 8], [decoder, 3], [decoder, 2],
    ];
    powerTargets.forEach(([target, terminal], i) => {
      const q = target.terminalPos(terminal);
      const stubX = q.x + target.terminalDir(terminal).x * 20;
      const stubY = q.y + target.terminalDir(terminal).y * 20;
      const railY = 80;
      connect(battery, 1, target, terminal,
        [pt(180, 1600), pt(180, railY), pt(stubX, railY), pt(stubX, stubY)], '#e11d48');
    });

    // Ground connections: each pull-down, both ICs, the display common cathode,
    // and CD4511 transparent-latch control (LE=0).
    const groundTargets = [
      ...[3, 2, 1, 0].map(bit => [aPulls[bit], 1]),
      ...[3, 2, 1, 0].map(bit => [bPulls[bit], 1]),
      [subPull, 1], [alu, 12], [decoder, 7], [decoder, 4], [display, 7],
    ];
    groundTargets.forEach(([target, terminal], i) => {
      const q = target.terminalPos(terminal);
      const dir = target.terminalDir(terminal);
      const stubX = q.x + dir.x * 20;
      const stubY = q.y + dir.y * 20;
      const laneX = 1040 + i * 20;
      connect(target, terminal, battery, 0,
        [pt(stubX, stubY), pt(laneX, stubY), pt(laneX, 1780), pt(140, 1780), pt(140, 1600)], '#475569');
    });

    // A/B switch wipers feed both the ALU input and their own 10 kΩ pull-down.
    // Each signal route is orthogonal; the wire-endpoint netlist remains explicit.
    const aluInputByBit = {
      A: { 3: 0, 2: 2, 1: 7, 0: 14 },
      B: { 3: 8, 2: 3, 1: 6, 0: 13 },
    };
    for (const bit of [3, 2, 1, 0]) {
      const y = yByBit[bit];
      connect(aSwitches[bit], 1, aPulls[bit], 0, [], '#2563eb');
      connect(bSwitches[bit], 1, bPulls[bit], 0, [], '#16a34a');

      for (const [bank, switches] of [['A', aSwitches], ['B', bSwitches]]) {
        const sw = switches[bit];
        const targetIndex = aluInputByBit[bank][bit];
        const target = alu.terminalPos(targetIndex);
        const targetDir = alu.terminalDir(targetIndex);
        const targetStub = { x: target.x + targetDir.x * 20, y: target.y + targetDir.y * 20 };
        const source = sw.terminalPos(1);
        const startStub = { x: source.x + 20, y: source.y };
        const laneX = (bank === 'A' ? 960 : 1060) + bit * 20;
        connect(sw, 1, alu, targetIndex,
          [startStub, pt(laneX, y), pt(laneX, targetStub.y), pt(targetStub.x, targetStub.y)],
          bank === 'A' ? '#2563eb' : '#16a34a');
      }
    }

    // SUB signal with its 10 kΩ pull-down.
    connect(sub, 1, subPull, 0, [], '#7c3aed');
    const subPin = alu.terminalPos(11);
    connect(sub, 1, alu, 11,
      [pt(500, 820), pt(1100, 820), pt(1100, subPin.y), pt(subPin.x + 20, subPin.y)], '#7c3aed');

    // ALU sum S0..S3 -> CD4511 BCD inputs A..D (LSB first).
    const aluSums = [15, 5, 1, 9];
    const decoderInputs = [6, 0, 1, 5];
    for (let bit = 0; bit < 4; bit++) {
      const source = alu.terminalPos(aluSums[bit]);
      const target = decoder.terminalPos(decoderInputs[bit]);
      const sourceStub = { x: source.x + 20, y: source.y };
      const targetStub = { x: target.x - 20, y: target.y };
      const laneX = 1480 + bit * 40;
      connect(alu, aluSums[bit], decoder, decoderInputs[bit],
        [sourceStub, pt(laneX, source.y), pt(laneX, targetStub.y), targetStub], '#0d9488');
    }

    // Seven current-limiting resistors between CD4511 active-high outputs and
    // the existing common-cathode 7-segment component.
    const decoderOutputs = [11, 12, 13, 14, 15, 9, 10]; // a,b,c,d,e,f,g
    const displayInputs = [0, 1, 2, 3, 4, 5, 6];
    const segmentNames = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    const segmentResistors = [];
    for (let segment = 0; segment < 7; segment++) {
      const outPos = decoder.terminalPos(decoderOutputs[segment]);
      const resistor = add(new Resistor(2200, outPos.y, 330));
      segmentResistors.push(resistor);
      connect(decoder, decoderOutputs[segment], resistor, 0, [], '#e11d48');

      const displayPin = display.terminalPos(displayInputs[segment]);
      const displayDir = display.terminalDir(displayInputs[segment]);
      const displayStub = {
        x: displayPin.x + displayDir.x * 20,
        y: displayPin.y + displayDir.y * 20,
      };
      const resistorPin = resistor.terminalPos(1);
      const resistorStub = { x: resistorPin.x + 20, y: resistorPin.y };
      const laneX = 2320 + segment * 40;
      const targetY = displayStub.y;
      connect(resistor, 1, display, displayInputs[segment],
        [resistorStub, pt(laneX, resistorStub.y), pt(laneX, targetY), displayStub], '#f59e0b');
    }

    this.showLoadedCircuit();
    wb.select(alu);
  }

  /* ---------- Human-friendly pocket calculator: keypad + dual BCD displays ---------- */
  loadPocketCalculatorDemo() {
    const wb = this.workbench, sim = this.simulator;
    wb.clearAll();

    const add = component => sim.addComponent(component);
    const connect = (a, ta, b, tb, waypoints = [], color = '#2563eb') =>
      sim.addWire(new Wire(a, ta, b, tb, waypoints, color));
    const pt = (x, y) => ({ x, y });
    const stub = (component, terminal, length = 20) => {
      const p = component.terminalPos(terminal);
      const d = component.terminalDir(terminal);
      return pt(p.x + d.x * length, p.y + d.y * length);
    };
    const pathTo = (source, sourceTerm, target, targetTerm, laneX, laneY = null) => {
      const a = stub(source, sourceTerm);
      const b = stub(target, targetTerm);
      const y = laneY === null ? a.y : laneY;
      return [a, pt(laneX, y), pt(laneX, b.y), b];
    };

    // A 5 V rail is intentional: CD4511 and this simulator's 74C922-style
    // behavioral controller are designed for a 5 V logic domain.
    const battery = add(new Battery(120, 1480));
    battery.voltage = 5;
    const calc = add(new PocketCalculatorController(1950, 700));
    const decoderTens = add(new CD4511Decoder(2460, 730));
    const decoderOnes = add(new CD4511Decoder(2800, 730));
    const displayTens = add(new SevenSegmentDisplay(3310, 730));
    const displayOnes = add(new SevenSegmentDisplay(3500, 730));

    // Standard 4 × 4 calculator keypad, with two intentionally unused cells.
    // MCU KEY0..KEY9 map to the numeric label, ADD=10, SUB=11, EQ=12, CLR=13.
    const keypad = [
      [
        { label: '7', input: 7, key: '7' },
        { label: '8', input: 8, key: '8' },
        { label: '9', input: 9, key: '9' },
        { label: 'C', input: 13, key: 'Escape' },
      ],
      [
        { label: '4', input: 4, key: '4' },
        { label: '5', input: 5, key: '5' },
        { label: '6', input: 6, key: '6' },
        { label: '+', input: 10, key: '+' },
      ],
      [
        { label: '1', input: 1, key: '1' },
        { label: '2', input: 2, key: '2' },
        { label: '3', input: 3, key: '3' },
        { label: '−', input: 11, key: '-' },
      ],
      [
        { label: '0', input: 0, key: '0' },
        { label: '=', input: 12, key: 'Enter' },
        null,
        null,
      ],
    ];

    const buttonByInput = new Map();
    let keypadOrder = 0;
    for (let row = 0; row < keypad.length; row++) {
      for (let col = 0; col < keypad[row].length; col++) {
        const key = keypad[row][col];
        if (!key) continue;
        const x = 340 + col * 170;
        const y = 360 + row * 155;
        const button = new PushButton(x, y);
        button.label = key.label;
        button.key = key.key;
        const part = add(button);
        buttonByInput.set(key.input, { component: part, order: keypadOrder++, x, y, label: key.label });
      }
    }

    // One 10 kΩ pull-down per key input. Two neat banks keep the keypad and
    // 24-pin controller visually distinct and guarantee a defined logic LOW.
    const pullByInput = new Map();
    for (let input = 0; input < 14; input++) {
      const bank = input < 7 ? 0 : 1;
      const row = input < 7 ? input : input - 7;
      const x = 1080 + bank * 200;
      const y = 330 + row * 125;
      pullByInput.set(input, add(new Resistor(x, y, 10000)));
    }

    // Connect +5 V to each tactile button's first contact. Each button's
    // second contact is the signal node shared with its pull-down and MCU pin.
    for (const [input, record] of buttonByInput.entries()) {
      const button = record.component;
      const laneX = 175 + record.order * 9;
      const targetStub = stub(button, 0);
      connect(battery, 1, button, 0,
        [stub(battery, 1), pt(laneX, 1400), pt(laneX, record.y), targetStub], '#e11d48');
      connect(button, 1, pullByInput.get(input), 0,
        pathTo(button, 1, pullByInput.get(input), 0, 850 + record.order * 9), '#2563eb');
    }

    // Controller input terminal map: KEY0..KEY9 => 0..9, ADD=10, SUB=11,
    // CLR=22 and EQ=23 on the right edge of this 24-pin package.
    const controllerInputTerminal = input => input <= 11 ? input : (input === 12 ? 23 : 22);
    for (let input = 0; input < 14; input++) {
      const pull = pullByInput.get(input);
      const targetTerm = controllerInputTerminal(input);
      const target = stub(calc, targetTerm);
      const laneX = input <= 11 ? 1430 + input * 24 : 2140 + (input - 12) * 45;
      connect(pull, 0, calc, targetTerm,
        [stub(pull, 0), pt(laneX, pull.y), pt(laneX, target.y), target], '#0d9488');

      // Each pull-down bottom returns independently to the battery negative.
      const groundLaneX = 1470 + input * 11;
      const groundLaneY = 1260 + input * 9;
      connect(pull, 1, battery, 0,
        [stub(pull, 1), pt(groundLaneX, pull.y), pt(groundLaneX, groundLaneY),
          pt(190, groundLaneY), pt(190, 1400), stub(battery, 0)], '#475569');
    }

    // Power and ground for CALC-ALU controller (right-side pin 15 VCC / pin 16 GND).
    connect(battery, 1, calc, 21,
      [stub(battery, 1), pt(390, 1400), pt(390, 180), pt(2100, 180), pt(2100, 770), stub(calc, 21)], '#e11d48');
    connect(calc, 20, battery, 0,
      [stub(calc, 20), pt(2200, 750), pt(2200, 1390), pt(190, 1390), pt(190, 1400), stub(battery, 0)], '#475569');

    // Dual CD4511 power and control pins: LT=HIGH, BI=HIGH, LE=LOW (transparent).
    for (const [decoder, xLane] of [[decoderTens, 2260], [decoderOnes, 2650]]) {
      for (const terminal of [8, 2, 3]) {
        const dst = stub(decoder, terminal);
        connect(battery, 1, decoder, terminal,
          [stub(battery, 1), pt(xLane, 1400), pt(xLane, 250), pt(dst.x, 250), dst], '#e11d48');
      }
      for (const terminal of [7, 4]) {
        const dst = stub(decoder, terminal);
        connect(decoder, terminal, battery, 0,
          [dst, pt(xLane + 20, dst.y), pt(xLane + 20, 1390), pt(180, 1390), pt(180, 1400), stub(battery, 0)], '#475569');
      }
    }

    // CALC-ALU BCD buses -> each CD4511 A/B/C/D input (D0 is least significant).
    const decoderBCDInputs = [6, 0, 1, 5]; // CD4511 A, B, C, D = D0, D1, D2, D3
    const tensOutputs = [19, 18, 17, 16]; // CALC pins 17..20, TENS D0..D3
    const onesOutputs = [15, 14, 13, 12]; // CALC pins 21..24, ONES D0..D3
    for (let bit = 0; bit < 4; bit++) {
      const sourcePin = tensOutputs[bit];
      const targetPin = decoderBCDInputs[bit];
      const target = stub(decoderTens, targetPin);
      connect(calc, sourcePin, decoderTens, targetPin,
        [stub(calc, sourcePin), pt(2180 + bit * 32, calc.terminalPos(sourcePin).y),
          pt(2180 + bit * 32, target.y), target], '#7c3aed');

      const sourcePin2 = onesOutputs[bit];
      const target2 = stub(decoderOnes, targetPin);
      connect(calc, sourcePin2, decoderOnes, targetPin,
        [stub(calc, sourcePin2), pt(2580 + bit * 30, calc.terminalPos(sourcePin2).y),
          pt(2580 + bit * 30, target2.y), target2], '#0d9488');
    }

    // Each decoder's seven active-high outputs drives its own common-cathode
    // display through 330 Ω segment resistors.
    const decoderOutputs = [11, 12, 13, 14, 15, 9, 10]; // a,b,c,d,e,f,g
    const segmentColours = ['#e11d48', '#f59e0b', '#facc15', '#16a34a', '#2563eb', '#7c3aed', '#0d9488'];
    const displayPairs = [
      { decoder: decoderTens, display: displayTens, resistorX: 3010, laneBase: 3090, groundLane: 3220 },
      { decoder: decoderOnes, display: displayOnes, resistorX: 3200, laneBase: 3300, groundLane: 3410 },
    ];

    for (const [displayIndex, pair] of displayPairs.entries()) {
      for (let segment = 0; segment < 7; segment++) {
        const outputPin = decoderOutputs[segment];
        const outputY = pair.decoder.terminalPos(outputPin).y;
        const resistorY = 560 + segment * 55;
        const resistor = add(new Resistor(pair.resistorX, resistorY, 330));
        connect(pair.decoder, outputPin, resistor, 0,
          [stub(pair.decoder, outputPin), pt(2580 + displayIndex * 330 + segment * 20, outputY),
            pt(2580 + displayIndex * 330 + segment * 20, resistorY), stub(resistor, 0)], segmentColours[segment]);

        const displayPin = pair.display.terminalPos(segment);
        const displayTarget = stub(pair.display, segment);
        const resistorSource = stub(resistor, 1);
        const laneX = pair.laneBase + segment * 19;
        connect(resistor, 1, pair.display, segment,
          [resistorSource, pt(laneX, resistorSource.y), pt(laneX, displayTarget.y), displayTarget], segmentColours[segment]);
      }

      // Common cathode of each 7-segment package returns to circuit ground.
      const displayComStub = stub(pair.display, 7);
      connect(pair.display, 7, battery, 0,
        [displayComStub, pt(pair.groundLane, displayComStub.y),
          pt(pair.groundLane, 1390), pt(180, 1390), pt(180, 1400), stub(battery, 0)], '#475569');
    }

    this.showLoadedCircuit();
    wb.select(calc);
  }

  renderInspector(sel) {
    const root = this.inspectorEl;
    root.innerHTML = '';
    this.readoutEl = null;

    if (!sel) {
      const p = document.createElement('span');
      p.className = 'inspector-empty';
      p.textContent = 'Scroll wheel to zoom · Drag empty space to pan · Click a part to inspect';
      root.appendChild(p);
      return;
    }

    const chip = document.createElement('span');
    chip.className = 'inspector-chip';
    chip.textContent = sel.displayName;
    root.appendChild(chip);

    if (sel.type === 'arduino-uno') {
      const ideButton = document.createElement('button');
      ideButton.type = 'button';
      ideButton.className = 'btn btn-primary btn-small arduino-ide-open-button';
      ideButton.textContent = '</> Code Editor';
      ideButton.addEventListener('click', () => this.openArduinoIDE(sel));
      root.appendChild(ideButton);
    }

    for (const prop of sel.getProperties()) {
      if (prop.type === 'info') {
        const note = document.createElement('span');
        note.className = 'inspector-note';
        note.textContent = prop.text || '';
        note.style.fontSize = '11px';
        note.style.lineHeight = '1.4';
        note.style.opacity = '0.78';
        root.appendChild(note);
        continue;
      }
      if (prop.type === 'button') {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-small';
        btn.textContent = prop.label;
        btn.addEventListener('click', () => prop.action(sel));
        root.appendChild(btn);
        continue;
      }

      const label = document.createElement('label');
      label.className = 'inspector-field';
      label.append(prop.label);

      if (prop.type === 'range') {
        const input = document.createElement('input');
        input.type = 'range';
        input.min = prop.min; input.max = prop.max; input.step = prop.step;
        input.value = sel[prop.key];
        const value = document.createElement('span');
        value.className = 'inspector-range-value';
        value.textContent = `${sel[prop.key]}${prop.unit || ''}`;
        input.addEventListener('input', () => {
          const v = parseFloat(input.value);
          if (Number.isFinite(v)) {
            sel[prop.key] = v;
            value.textContent = `${v}${prop.unit || ''}`;
          }
        });
        label.append(input, value);
      } else if (prop.type === 'checkbox') {
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !!sel[prop.key];
        input.addEventListener('change', () => { sel[prop.key] = input.checked; });
        label.appendChild(input);
      } else if (prop.type === 'select') {
        const select = document.createElement('select');
        for (const o of prop.options) {
          const opt = document.createElement('option');
          opt.value = o.value; opt.textContent = o.label;
          select.appendChild(opt);
        }
        select.value = sel[prop.key];
        select.addEventListener('change', () => {
          sel[prop.key] = select.value;
          if (prop.rerender) this.renderInspector(sel);   // e.g. tier change resets the Gap slider
        });
        label.appendChild(select);
      } else if (prop.type === 'text') {
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = prop.maxLength || 24;
        input.value = sel[prop.key] ?? '';
        input.placeholder = prop.placeholder || '';
        input.addEventListener('input', () => {
          sel[prop.key] = input.value.slice(0, input.maxLength);
        });
        label.appendChild(input);
      } else {
        const input = document.createElement('input');
        input.type = 'number';
        input.min = prop.min; input.max = prop.max; input.step = prop.step;
        input.value = sel[prop.key];
        input.addEventListener('input', () => {
          const v = parseFloat(input.value);
          if (!Number.isNaN(v) && v >= prop.min && v <= prop.max) sel[prop.key] = v;
        });
        label.appendChild(input);
        if (prop.unit) {
          const unit = document.createElement('span');
          unit.className = 'inspector-unit';
          unit.textContent = prop.unit;
          label.appendChild(unit);
        }
      }
      root.appendChild(label);
    }

    const readout = document.createElement('span');
    readout.className = 'inspector-readout';
    readout.textContent = sel.getReadout();
    root.appendChild(readout);
    this.readoutEl = readout;
  }
}

export function initUI(WorkbenchClass) {
  new App(WorkbenchClass);
}