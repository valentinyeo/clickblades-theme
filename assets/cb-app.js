"use strict";
(() => {
  var __defProp = Object.defineProperty;
  var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
  var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);

  // src/fitment.ts
  var FitmentIndexError = class extends Error {
    constructor(code, problems) {
      super(`${code}: ${problems.join("; ")}`);
      __publicField(this, "code");
      __publicField(this, "problems");
      this.name = "FitmentIndexError";
      this.code = code;
      this.problems = problems;
    }
  };
  function normalise(value) {
    return value.trim().toLowerCase();
  }
  function slugify(value) {
    return value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  }
  function vehicleId(identity) {
    return slugify(
      [
        identity.make,
        identity.model,
        String(identity.yearFrom),
        String(identity.yearTo),
        identity.series,
        identity.body
      ].join(" ")
    );
  }
  function matches(value, needle) {
    if (needle === null || needle === void 0 || needle.trim() === "") {
      return true;
    }
    return normalise(value) === normalise(needle);
  }
  function adaptorKeyFor(position, code) {
    return `${position}:${code.trim()}`;
  }
  function kitHandle(identity) {
    return slugify(
      [
        identity.make,
        identity.model,
        String(identity.yearFrom),
        String(identity.yearTo),
        identity.series,
        "wiper blades"
      ].join(" ")
    );
  }
  function compareVehicles(a, b) {
    const byMake = a.make.localeCompare(b.make);
    if (byMake !== 0) {
      return byMake;
    }
    const byModel = a.model.localeCompare(b.model);
    if (byModel !== 0) {
      return byModel;
    }
    if (a.yearFrom !== b.yearFrom) {
      return a.yearFrom - b.yearFrom;
    }
    return a.label.localeCompare(b.label);
  }
  function findVehicles(index, query) {
    const year = query.year;
    return index.vehicles.filter((vehicle) => matches(vehicle.make, query.make)).filter((vehicle) => matches(vehicle.model, query.model)).filter((vehicle) => {
      if (year === void 0 || year === null) {
        return true;
      }
      return year >= vehicle.yearFrom && year <= vehicle.yearTo;
    }).slice().sort(compareVehicles);
  }
  function listMakes(index) {
    return [...new Set(index.vehicles.map((vehicle) => vehicle.make))].sort(
      (a, b) => a.localeCompare(b)
    );
  }
  function listModels(index, make2) {
    return [
      ...new Set(
        index.vehicles.filter((vehicle) => matches(vehicle.make, make2)).map((vehicle) => vehicle.model)
      )
    ].sort((a, b) => a.localeCompare(b));
  }
  function listYears(index, make2, model) {
    const years = /* @__PURE__ */ new Set();
    for (const vehicle of index.vehicles) {
      if (!matches(vehicle.make, make2) || !matches(vehicle.model, model)) {
        continue;
      }
      for (let year = vehicle.yearFrom; year <= vehicle.yearTo; year += 1) {
        years.add(year);
      }
    }
    return [...years].sort((a, b) => b - a);
  }

  // src/kit.ts
  var KIT_LABELS = {
    front: "Front Pair",
    "front-rear": "Front & Rear",
    rear: "Rear Only"
  };
  function readAdaptor(index, position, code) {
    return index.adaptors[adaptorKeyFor(position, code)] ?? null;
  }
  function readPrice(index, sku) {
    return index.skuCatalog[sku]?.priceAud ?? 0;
  }
  function isBound(index, sku) {
    const variantId = index.skuCatalog[sku]?.variantId;
    return typeof variantId === "number" && variantId > 0;
  }
  function sumPrices(values) {
    const total = values.reduce((running, value) => running + value, 0);
    return Math.round(total * 100) / 100;
  }
  function buildKitView(index, vehicle) {
    const { front, rear } = vehicle;
    const frontAdaptor = readAdaptor(index, "front", front.adaptorCode);
    const rearAdaptor = rear === null ? null : readAdaptor(index, "rear", rear.adaptorCode);
    const line = (position, role, sizeIn, mm, sku, adaptor) => ({
      position,
      role,
      sizeIn,
      mm,
      sku,
      priceAud: readPrice(index, sku),
      adaptorCode: adaptor?.code ?? "",
      adaptorLabel: adaptor?.label ?? "Needs staff check",
      needsStaffCheck: adaptor === null || adaptor.needsStaffCheck
    });
    const lines = [line("Driver", "front", front.driver.in, front.driver.mm, front.driver.sku, frontAdaptor)];
    if (front.kind === "pair") {
      lines.push(
        line("Passenger", "front", front.passenger.in, front.passenger.mm, front.passenger.sku, frontAdaptor)
      );
    }
    if (rear !== null) {
      lines.push(line("Rear", "rear", rear.rearIn, rear.rearMm, rear.bladeSku, rearAdaptor));
    }
    const frontLines = lines.filter((entry) => entry.role === "front");
    const rearLines = lines.filter((entry) => entry.role === "rear");
    const kits = [
      {
        key: "front",
        label: frontLines.length === 1 ? "Front Blade" : KIT_LABELS.front,
        aud: sumPrices(frontLines.map((entry) => entry.priceAud)),
        skus: frontLines.map((entry) => entry.sku),
        lineCount: frontLines.length
      }
    ];
    if (rearLines.length > 0) {
      kits.push({
        key: "front-rear",
        label: KIT_LABELS["front-rear"],
        aud: sumPrices(lines.map((entry) => entry.priceAud)),
        skus: lines.map((entry) => entry.sku),
        lineCount: lines.length
      });
      kits.push({
        key: "rear",
        label: KIT_LABELS.rear,
        aud: sumPrices(rearLines.map((entry) => entry.priceAud)),
        skus: rearLines.map((entry) => entry.sku),
        lineCount: rearLines.length
      });
    }
    return {
      vehicle,
      lines,
      frontAdaptor,
      rearAdaptor,
      kits,
      bound: lines.every((entry) => isBound(index, entry.sku)),
      staffCheck: lines.some((entry) => entry.needsStaffCheck)
    };
  }
  function kitFor(view, key) {
    const wanted = view.kits.find((entry) => entry.key === key);
    const fallback = view.kits[0];
    if (wanted !== void 0) {
      return wanted;
    }
    if (fallback === void 0) {
      return { key: "front", label: KIT_LABELS.front, aud: 0, skus: [], lineCount: 0 };
    }
    return fallback;
  }
  function sizeSummary(view) {
    return view.lines.map((entry) => `${entry.position} ${String(entry.sizeIn)} in`).join(" \xB7 ");
  }
  function kitCall(index, view) {
    if (view.bound) {
      return null;
    }
    if (index.kitProductVehicleIds.includes(view.vehicle.id)) {
      return {
        kind: "kit-page",
        label: "Open the kit page",
        href: `/products/${kitHandle(view.vehicle)}`
      };
    }
    return {
      kind: "request",
      label: "Request exact-fit order",
      href: `/pages/contact?vehicle=${encodeURIComponent(view.vehicle.label)}`,
      notice: "Need help ordering this exact kit? Send your vehicle details and our Australian team will confirm and dispatch your blades."
    };
  }

  // src/types.ts
  function isShopifyVariantId(value) {
    return typeof value === "number" && Number.isInteger(value) && value > 0;
  }

  // src/cart.ts
  var CartError = class extends Error {
    constructor(code, detail) {
      super(`${code}: ${detail}`);
      __publicField(this, "code");
      __publicField(this, "detail");
      this.name = "CartError";
      this.code = code;
      this.detail = detail;
    }
  };
  function toVariantId(raw, sku) {
    if (!isShopifyVariantId(raw)) {
      throw new CartError(
        "unbound-variant",
        `SKU ${sku} has no Shopify variant id; import the product and fill shopify_variant_id in data/clickblades-skus.csv`
      );
    }
    return raw;
  }
  function readBlade(index, sku) {
    const blade = index.skuCatalog[sku];
    if (blade === void 0) {
      throw new CartError("unknown-sku", `SKU ${sku} is not in the blade catalogue`);
    }
    return blade;
  }
  function readAdaptor2(index, code, position) {
    const expected = position === "Rear" ? "rear" : "front";
    const adaptor = index.adaptors[adaptorKeyFor(expected, code)];
    if (adaptor === void 0) {
      throw new CartError("unknown-adaptor", `adaptor code ${code} is not in the adaptor table`);
    }
    if (adaptor.position !== expected) {
      throw new CartError(
        "unknown-adaptor",
        `adaptor ${code} is a ${adaptor.position} adaptor but was used at ${position}`
      );
    }
    return adaptor;
  }
  function buildLine(index, vehicle, blade, position, adaptorCode) {
    const priced = readBlade(index, blade.sku);
    const adaptor = readAdaptor2(index, adaptorCode, position);
    const line = {
      id: toVariantId(priced.variantId, blade.sku),
      quantity: 1,
      properties: {
        "Fits Vehicle": vehicle.label,
        Position: position,
        Adaptor: adaptor.label
      }
    };
    return { line, priceAud: priced.priceAud };
  }
  function roundMoney(value) {
    return Math.round(value * 100) / 100;
  }
  function staffCheckNote(position) {
    return position === "Rear" ? {
      code: "staff-check-rear-adaptor",
      message: "Our team confirms your rear adaptor before the order ships."
    } : {
      code: "staff-check-front-adaptor",
      message: "Our team confirms your front adaptor before the order ships."
    };
  }
  function buildCartAdd(index, vehicle, options) {
    const { front } = vehicle;
    if (front.driver.sku === "") {
      throw new CartError("no-front-fitment", `vehicle ${vehicle.id} has no front blade`);
    }
    const lines = [];
    const notes = [];
    let subtotalAud = 0;
    const addFront = (blade, position) => {
      const built = buildLine(index, vehicle, blade, position, front.adaptorCode);
      lines.push(built.line);
      subtotalAud += built.priceAud;
      if (readAdaptor2(index, front.adaptorCode, position).needsStaffCheck) {
        const note = staffCheckNote(position);
        if (!notes.some((existing) => existing.code === note.code)) {
          notes.push(note);
        }
      }
    };
    addFront(front.driver, "Driver");
    switch (front.kind) {
      case "pair":
        addFront(front.passenger, "Passenger");
        break;
      case "single":
        break;
      default: {
        const exhaustive = front;
        throw new CartError("no-front-fitment", `unhandled front layout ${JSON.stringify(exhaustive)}`);
      }
    }
    if (options.includeRear) {
      if (vehicle.rear === null) {
        notes.push({
          code: "rear-not-mapped",
          message: "This vehicle has no rear blade in our catalogue yet. The front kit ships on its own."
        });
      } else {
        const built = buildLine(
          index,
          vehicle,
          { sku: vehicle.rear.bladeSku },
          "Rear",
          vehicle.rear.adaptorCode
        );
        lines.push(built.line);
        subtotalAud += built.priceAud;
        if (readAdaptor2(index, vehicle.rear.adaptorCode, "Rear").needsStaffCheck) {
          notes.push(staffCheckNote("Rear"));
        }
      }
    }
    return {
      payload: { items: lines },
      notes,
      subtotalAud: roundMoney(subtotalAud)
    };
  }
  function buildKitProductAdd(view, variantId, kitKey) {
    if (!isShopifyVariantId(variantId)) {
      throw new CartError("unbound-variant", "the car kit product has no usable variant id");
    }
    const kit = kitFor(view, kitKey);
    const frontLines = view.lines.filter((entry) => entry.role === "front");
    const rearLine = view.lines.find((entry) => entry.role === "rear");
    const driver = frontLines[0];
    const passenger = frontLines[1];
    const adaptor = view.frontAdaptor?.label ?? "Needs staff check";
    const properties = {
      "Fits Vehicle": view.vehicle.label,
      Kit: KIT_LABELS[kitKey],
      "Driver SKU": driver?.sku ?? "",
      Adaptor: adaptor,
      ...passenger === void 0 ? {} : { "Passenger SKU": passenger.sku },
      ...rearLine === void 0 || kit.key === "front" ? {} : { "Rear SKU": rearLine.sku }
    };
    const notes = [];
    if (view.staffCheck) {
      notes.push(staffCheckNote("Driver"));
    }
    if (view.kits.every((entry) => entry.lineCount === 0)) {
      throw new CartError("no-front-fitment", `vehicle ${view.vehicle.id} has no blade to sell`);
    }
    return {
      payload: { items: [{ id: variantId, quantity: 1, properties }] },
      notes,
      subtotalAud: kit.aud
    };
  }
  function buildRearAdd(index, vehicle) {
    if (vehicle.rear === null) {
      throw new CartError("no-front-fitment", `vehicle ${vehicle.id} has no rear blade`);
    }
    const built = buildLine(index, vehicle, { sku: vehicle.rear.bladeSku }, "Rear", vehicle.rear.adaptorCode);
    const notes = [];
    if (readAdaptor2(index, vehicle.rear.adaptorCode, "Rear").needsStaffCheck) {
      notes.push(staffCheckNote("Rear"));
    }
    return {
      payload: { items: [built.line] },
      notes,
      subtotalAud: roundMoney(built.priceAud)
    };
  }

  // src/codec.ts
  var ROW_WIDTH = 21;
  var KIND_PAIR = 1;
  var NO_SLOT = -1;
  var NO_ADAPTOR = -1;
  function readObject(value) {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new FitmentIndexError("invalid-index", ["fitment index is not a JSON object"]);
    }
    return value;
  }
  function readArray(source, key, problems) {
    const value = source[key];
    if (!Array.isArray(value)) {
      problems.push(`"${key}" must be an array`);
      return [];
    }
    return value;
  }
  function readStringArray(source, key, problems) {
    const values = readArray(source, key, problems);
    const out = [];
    for (const value of values) {
      if (typeof value !== "string") {
        problems.push(`"${key}" holds a value that is not a string`);
        return out;
      }
      out.push(value);
    }
    return out;
  }
  function readNumber(value, where, problems) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      problems.push(`${where} is not a number`);
      return 0;
    }
    return value;
  }
  function readString(value, where, problems) {
    if (typeof value !== "string") {
      problems.push(`${where} is not a string`);
      return "";
    }
    return value;
  }
  function readCell(value, where, problems) {
    if (typeof value === "string") {
      return value;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    problems.push(`${where} is neither a string nor a finite number`);
    return 0;
  }
  function readDict(dictionary, value, where, problems) {
    const index = readNumber(value, where, problems);
    const found = dictionary[index];
    if (found === void 0) {
      problems.push(`${where} points at dictionary index ${String(index)}, which does not exist`);
      return "";
    }
    return found;
  }
  function readAdaptorAt(adaptors, adaptorKeys, value, where, problems) {
    if (typeof value === "number" && value === NO_ADAPTOR) {
      return "";
    }
    const key = readDict(adaptorKeys, value, where, problems);
    const adaptor = adaptors[key];
    if (adaptor === void 0) {
      if (key !== "") {
        problems.push(`${where} references unknown adaptor ${key}`);
      }
      return "";
    }
    return adaptor.code;
  }
  function readSlot(videoSlots, value, where, problems) {
    const index = readNumber(value, where, problems);
    if (index === NO_SLOT) {
      return null;
    }
    const found = videoSlots[index];
    if (found === void 0) {
      problems.push(`${where} points at video slot ${String(index)}, which does not exist`);
      return null;
    }
    return found;
  }
  function readBladeSku(entry, key, problems) {
    const source = readObject(entry);
    const role = source["role"];
    const priceAud = source["priceAud"];
    const variantId = source["variantId"];
    if (role !== "front" && role !== "rear") {
      problems.push(`sku ${key} has an invalid role`);
      return null;
    }
    if (typeof priceAud !== "number" || !Number.isFinite(priceAud)) {
      problems.push(`sku ${key} has no price`);
      return null;
    }
    if (variantId !== null && !isShopifyVariantId(variantId)) {
      problems.push(`sku ${key} has an invalid variant id`);
      return null;
    }
    return {
      sku: readString(source["sku"], `sku ${key} name`, problems),
      role,
      sizeIn: readNumber(source["sizeIn"], `sku ${key} size`, problems),
      priceAud,
      variantId: variantId === null ? null : variantId
    };
  }
  function readAdaptor3(entry, key, problems) {
    const source = readObject(entry);
    const role = source["position"];
    if (role !== "front" && role !== "rear") {
      problems.push(`adaptor ${key} has an invalid position`);
      return null;
    }
    const optionalString = (name) => {
      const value = source[name];
      if (value === null || value === void 0) {
        return null;
      }
      if (typeof value !== "string") {
        problems.push(`adaptor ${key} ${name} is not a string`);
        return null;
      }
      return value === "" ? null : value;
    };
    return {
      code: readString(source["code"], `adaptor ${key} code`, problems),
      sku: readString(source["sku"], `adaptor ${key} sku`, problems),
      label: readString(source["label"], `adaptor ${key} label`, problems),
      position: role,
      arm: readString(source["arm"], `adaptor ${key} arm`, problems),
      needsStaffCheck: source["needsStaffCheck"] === true,
      kitImageUrl: optionalString("kitImageUrl"),
      videoUrl: optionalString("videoUrl")
    };
  }
  function buildFront(row, dictionaries, adaptorCode, videoSlot, where, problems) {
    const driver = {
      in: readNumber(row[8], `${where} driverIn`, problems),
      mm: readNumber(row[9], `${where} driverMm`, problems),
      sku: readDict(dictionaries.skuKeys, row[10], `${where} driverSku`, problems)
    };
    if (row[7] === KIND_PAIR) {
      return {
        kind: "pair",
        driver,
        passenger: {
          in: readNumber(row[13], `${where} passengerIn`, problems),
          mm: readNumber(row[14], `${where} passengerMm`, problems),
          sku: readDict(dictionaries.skuKeys, row[15], `${where} passengerSku`, problems)
        },
        adaptorCode,
        videoSlot
      };
    }
    return { kind: "single", driver, adaptorCode, videoSlot };
  }
  function buildRear(row, dictionaries, adaptorCode, videoSlot, where, problems) {
    const rearIn = readNumber(row[16], `${where} rearIn`, problems);
    if (rearIn === 0) {
      return null;
    }
    return {
      rearIn,
      rearMm: readNumber(row[17], `${where} rearMm`, problems),
      bladeSku: readDict(dictionaries.skuKeys, row[18], `${where} rearSku`, problems),
      adaptorCode,
      videoSlot
    };
  }
  function decodeIndex(raw) {
    const source = readObject(raw);
    const problems = [];
    if (source["version"] !== 1) {
      problems.push("unsupported fitment index version");
    }
    const store = readString(source["store"], "store", problems);
    if (source["currency"] !== "AUD") {
      problems.push("currency must be AUD");
    }
    const sourceRows = readNumber(source["sourceRows"], "sourceRows", problems);
    const kitProductHandles = readStringArray(source, "kitProductHandles", problems);
    const kitProductVehicleIds = readStringArray(source, "kitProductVehicleIds", problems);
    const makes = readStringArray(source, "makes", problems);
    const models = readStringArray(source, "models", problems);
    const series = readStringArray(source, "series", problems);
    const bodies = readStringArray(source, "bodies", problems);
    const videoSlots = readStringArray(source, "videoSlots", problems);
    const skuKeys = readStringArray(source, "skuKeys", problems);
    const adaptorKeys = readStringArray(source, "adaptorKeys", problems);
    const dictionaries = { skuKeys, adaptorKeys };
    const skuSource = readObject(source["skuCatalog"]);
    const skuCatalog = {};
    for (const [key, entry] of Object.entries(skuSource)) {
      const blade = readBladeSku(entry, key, problems);
      if (blade !== null) {
        skuCatalog[key] = blade;
      }
    }
    const adaptorSource = readObject(source["adaptors"]);
    const adaptors = {};
    for (const [key, entry] of Object.entries(adaptorSource)) {
      const adaptor = readAdaptor3(entry, key, problems);
      if (adaptor !== null) {
        adaptors[key] = adaptor;
      }
    }
    const vehicles = [];
    const rows = readArray(source, "vehicles", problems);
    rows.forEach((rawRow, index) => {
      const where = `vehicle row ${String(index + 1)}`;
      if (!Array.isArray(rawRow)) {
        problems.push(`${where} is not an array`);
        return;
      }
      if (rawRow.length !== ROW_WIDTH) {
        problems.push(`${where} has ${String(rawRow.length)} fields, expected ${String(ROW_WIDTH)}`);
        return;
      }
      const row = rawRow.map((cell) => readCell(cell, `${where} field`, problems));
      const make2 = readDict(makes, row[0], `${where} make`, problems);
      const model = readDict(models, row[1], `${where} model`, problems);
      const seriesName = readDict(series, row[2], `${where} series`, problems);
      const body = readDict(bodies, row[3], `${where} body`, problems);
      const yearFrom = readNumber(row[4], `${where} yearFrom`, problems);
      const yearTo = readNumber(row[5], `${where} yearTo`, problems);
      const label = readString(row[6], `${where} label`, problems);
      const frontAdaptor = readAdaptorAt(adaptors, adaptorKeys, row[11], `${where} frontAdaptor`, problems);
      const rearAdaptor = readAdaptorAt(adaptors, adaptorKeys, row[19], `${where} rearAdaptor`, problems);
      const frontVideo = readSlot(videoSlots, row[12], `${where} frontVideo`, problems);
      const rearVideo = readSlot(videoSlots, row[20], `${where} rearVideo`, problems);
      const identity = { make: make2, model, series: seriesName, body, yearFrom, yearTo };
      vehicles.push({
        id: vehicleId(identity),
        ...identity,
        label,
        front: buildFront(row, dictionaries, frontAdaptor, frontVideo, where, problems),
        rear: buildRear(row, dictionaries, rearAdaptor, rearVideo, where, problems)
      });
    });
    if (problems.length > 0) {
      throw new FitmentIndexError("invalid-index", problems);
    }
    return {
      version: 1,
      store,
      currency: "AUD",
      sourceRows,
      kitProductHandles,
      kitProductVehicleIds,
      skuCatalog,
      adaptors,
      vehicles
    };
  }

  // src/cart-api.ts
  var CART_ADD_URL = "/cart/add.js";
  var INDEX_URL_META = 'meta[name="cb-fitment-index-url"]';
  var INDEX_URL_ATTR = "[data-cb-index-url]";
  var indexPromise = null;
  function readIndexUrl(root = document) {
    const meta = root.querySelector(INDEX_URL_META);
    const fromMeta = meta instanceof HTMLMetaElement ? meta.content.trim() : "";
    if (fromMeta !== "") {
      return fromMeta;
    }
    const host = root.querySelector(INDEX_URL_ATTR);
    const fromAttr = host instanceof HTMLElement ? (host.dataset["cbIndexUrl"] ?? "").trim() : "";
    if (fromAttr !== "") {
      return fromAttr;
    }
    return null;
  }
  function loadFitmentIndex(url) {
    if (indexPromise !== null) {
      return indexPromise;
    }
    if (url.trim() === "") {
      return Promise.reject(new Error("the theme layout published no fitment index URL"));
    }
    indexPromise = fetch(url, { headers: { Accept: "application/json" } }).then((response) => {
      if (!response.ok) {
        throw new Error(`fitment index request failed with ${String(response.status)}`);
      }
      return response.json();
    }).then((raw) => decodeIndex(raw)).catch((error) => {
      indexPromise = null;
      throw error instanceof Error ? error : new Error("fitment index could not be read");
    });
    return indexPromise;
  }
  async function postCartAdd(payload) {
    const response = await fetch(CART_ADD_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) {
      throw new CartError(
        "cart-rejected",
        `cart add rejected with ${String(response.status)}; the variant may not be imported yet`
      );
    }
  }

  // src/dom.ts
  function qs(selector, root = document) {
    return root.querySelector(selector);
  }
  function qsa(selector, root = document) {
    return [...root.querySelectorAll(selector)];
  }
  function make(tag, spec = {}) {
    const element = document.createElement(tag);
    if (spec.class !== void 0) {
      element.className = spec.class;
    }
    if (spec.text !== void 0) {
      element.textContent = spec.text;
    }
    for (const [name, value] of Object.entries(spec.attrs ?? {})) {
      element.setAttribute(name, value);
    }
    for (const child of spec.children ?? []) {
      if (child !== null) {
        element.append(child);
      }
    }
    return element;
  }
  function onClick(target, handler) {
    if (target === null) {
      return;
    }
    target.addEventListener("click", (event) => {
      if (event instanceof MouseEvent) {
        handler(event);
      }
    });
  }
  function onKey(key, handler) {
    document.addEventListener("keydown", (event) => {
      if (event.key === key) {
        handler(event);
      }
    });
  }
  var AUD = new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: 2
  });
  function money(value) {
    return AUD.format(value);
  }
  function setData(element, key, value) {
    element.dataset[key] = value;
  }
  function data(element, key) {
    return element.dataset[key] ?? "";
  }
  function show(element, visible) {
    if (element === null) {
      return;
    }
    element.toggleAttribute("hidden", !visible);
  }

  // src/cart-drawer.ts
  function isRecord(value) {
    return typeof value === "object" && value !== null;
  }
  function asString(value, fallback = "") {
    return typeof value === "string" ? value : fallback;
  }
  function asNumber(value) {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
  }
  function readProperties(value) {
    const properties = {};
    if (!isRecord(value)) {
      return properties;
    }
    for (const [key, raw] of Object.entries(value)) {
      if (key.startsWith("_") || raw === null || typeof raw === "object") {
        continue;
      }
      const text = typeof raw === "string" ? raw : String(raw);
      if (text !== "") {
        properties[key] = text;
      }
    }
    return properties;
  }
  function parseCart(value) {
    if (!isRecord(value) || !Array.isArray(value["items"])) {
      return null;
    }
    const lines = [];
    for (const raw of value["items"]) {
      if (!isRecord(raw)) {
        return null;
      }
      const key = asString(raw["key"]);
      if (key === "") {
        return null;
      }
      lines.push({
        key,
        quantity: asNumber(raw["quantity"]),
        title: asString(raw["product_title"], asString(raw["title"], "Blade")),
        variantTitle: asString(raw["variant_title"]) === "Default Title" ? "" : asString(raw["variant_title"]),
        finalLinePrice: asNumber(raw["final_line_price"]),
        properties: readProperties(raw["properties"]),
        url: typeof raw["url"] === "string" ? raw["url"] : null
      });
    }
    return { itemCount: asNumber(value["item_count"]), totalPrice: asNumber(value["total_price"]), lines };
  }
  var PROPERTY_ORDER = ["Fits Vehicle", "Kit", "Position", "Adaptor", "Driver SKU", "Passenger SKU", "Rear SKU"];
  function propertiesOf(line) {
    const names = PROPERTY_ORDER.filter((name) => line.properties[name] !== void 0);
    if (names.length === 0) {
      return null;
    }
    return make("ul", {
      class: "cb-line__props",
      children: names.map((name) => make("li", { text: `${name}: ${line.properties[name] ?? ""}` }))
    });
  }
  function lineNode(line, busy) {
    const quantity = make("span", { class: "cb-line__count", text: String(line.quantity) });
    const step = (label, direction) => make("button", {
      class: "cb-line__step",
      text: label,
      attrs: {
        type: "button",
        "data-cb-qty": direction,
        "data-cb-key": line.key,
        "aria-label": `${direction === "inc" ? "Add one" : "Remove one"} ${line.title}`
      }
    });
    const remove = make("button", {
      class: "cb-line__remove",
      text: "Remove",
      attrs: { type: "button", "data-cb-qty": "remove", "data-cb-key": line.key }
    });
    const title = line.url === null ? make("p", { class: "cb-line__title", text: line.title }) : make("a", { class: "cb-line__title", text: line.title, attrs: { href: line.url } });
    const node = make("li", {
      class: "cb-line",
      attrs: { "data-cb-line": line.key },
      children: [
        make("div", {
          class: "cb-line__main",
          children: [
            title,
            line.variantTitle === "" ? null : make("p", { class: "cb-line__variant", text: line.variantTitle }),
            propertiesOf(line)
          ]
        }),
        make("div", {
          class: "cb-line__qty",
          attrs: busy.value ? { "data-cb-busy": "true" } : {},
          children: [step("\u2212", "dec"), quantity, step("+", "inc")]
        }),
        make("p", { class: "cb-line__price", text: money(line.finalLinePrice / 100) }),
        remove
      ]
    });
    return node;
  }
  function createCartDrawer() {
    const root = qs("[data-cb-drawer]");
    const lines = qs("[data-cb-drawer-lines]");
    const empty = qs("[data-cb-drawer-empty]");
    const subtotal = qs("[data-cb-drawer-subtotal]");
    const checkout = qs("[data-cb-drawer-checkout]");
    const status = qs("[data-cb-drawer-status]");
    const lastTrigger = { element: null };
    const busy = { value: false };
    const setCounts = (count) => {
      for (const badge of qsa("[data-cb-cart-count]")) {
        badge.textContent = String(count);
      }
    };
    const render = (cart) => {
      setCounts(cart.itemCount);
      if (subtotal !== null) {
        subtotal.textContent = money(cart.totalPrice / 100);
      }
      if (lines !== null) {
        lines.replaceChildren(...cart.lines.map((line) => lineNode(line, busy)));
      }
      show(empty, cart.lines.length === 0);
      show(lines, cart.lines.length > 0);
      if (checkout !== null) {
        checkout.toggleAttribute("hidden", cart.lines.length === 0);
      }
    };
    const readCart = () => {
      fetch("/cart.js", { headers: { Accept: "application/json" } }).then((response) => response.ok ? response.json() : null).then((raw) => {
        const cart = parseCart(raw);
        if (cart !== null) {
          render(cart);
        }
      }).catch(() => void 0);
    };
    let closeTimer = 0;
    const open = () => {
      if (root === null) {
        return;
      }
      window.clearTimeout(closeTimer);
      root.removeAttribute("hidden");
      root.setAttribute("aria-hidden", "false");
      document.body.classList.add("cb-drawer-open");
      readCart();
      window.requestAnimationFrame(() => {
        root.classList.add("cb-drawer--open");
        const first = qs("[data-cb-drawer-close]", root);
        if (first !== null) {
          first.focus();
        }
      });
    };
    const close = () => {
      if (root === null) {
        return;
      }
      root.classList.remove("cb-drawer--open");
      root.setAttribute("aria-hidden", "true");
      document.body.classList.remove("cb-drawer-open");
      closeTimer = window.setTimeout(() => {
        root.setAttribute("hidden", "");
      }, 220);
      if (lastTrigger.element !== null) {
        lastTrigger.element.focus();
      }
    };
    const fail = (message) => {
      if (status !== null) {
        status.textContent = message;
        show(status, true);
      }
    };
    for (const trigger of qsa("[data-cb-drawer-open]")) {
      onClick(trigger, (event) => {
        event.preventDefault();
        lastTrigger.element = trigger;
        open();
      });
    }
    for (const closer of qsa("[data-cb-drawer-close]")) {
      onClick(closer, (event) => {
        event.preventDefault();
        close();
      });
    }
    onKey("Escape", () => {
      if (root !== null && !root.hasAttribute("hidden")) {
        close();
      }
    });
    onKey("Tab", (event) => {
      if (root === null || root.hasAttribute("hidden")) {
        return;
      }
      const panel = qs(".cb-drawer__panel", root);
      if (panel === null) {
        return;
      }
      const focusable = qsa(
        'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
        panel
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (first === void 0 || last === void 0) {
        return;
      }
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === null)) {
        event.preventDefault();
        last.focus();
        return;
      }
      if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    });
    onClick(lines, (event) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const button = target.closest("[data-cb-qty]");
      if (button === null) {
        return;
      }
      const key = data(button, "cbKey");
      const direction = data(button, "cbQty");
      if (key === "" || direction === "") {
        return;
      }
      const line = qs(`[data-cb-line="${CSS.escape(key)}"]`, lines ?? document);
      const current = Number.parseInt(
        line?.querySelector(".cb-line__count")?.textContent ?? "1",
        10
      );
      const next = direction === "remove" ? 0 : direction === "inc" ? current + 1 : Math.max(0, current - 1);
      if (busy.value) {
        return;
      }
      busy.value = true;
      if (line !== null) {
        line.setAttribute("data-cb-busy", "true");
      }
      fetch("/cart/change.js", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ id: key, quantity: next })
      }).then((response) => response.ok ? response.json() : null).then((raw) => {
        const cart = parseCart(raw);
        if (cart !== null) {
          render(cart);
        } else {
          readCart();
        }
      }).catch(() => readCart()).finally(() => {
        busy.value = false;
      });
    });
    return {
      open,
      close,
      refresh: readCart,
      fail
    };
  }

  // src/finder.ts
  var FIND_MAKE_EVENT = "cb:find-make";
  function newestOf(vehicles) {
    const sorted = vehicles.slice().sort((a, b) => b.yearTo - a.yearTo || b.yearFrom - a.yearFrom || a.label.localeCompare(b.label));
    return sorted[0] ?? null;
  }
  function fillSelect(select, values, placeholder) {
    const blank = make("option", { text: placeholder, attrs: { value: "" } });
    select.replaceChildren(
      blank,
      ...values.map((value) => make("option", { text: value, attrs: { value } }))
    );
  }
  function renderResult(index, view, deps) {
    const { vehicle } = view;
    const frontKit = view.kits[0];
    const fullKit = view.kits.find((entry) => entry.key === "front-rear");
    const note = make("p", { class: "cb-finder__note" });
    const notice = make("p", { class: "cb-note cb-note--warn cb-finder__notice" });
    const lineItems = view.lines.map(
      (entry) => make("li", {
        class: "cb-kit__line",
        children: [
          make("span", { class: "cb-kit__pos", text: entry.position }),
          make("span", { class: "cb-kit__size", text: `${String(entry.sizeIn)} in / ${String(entry.mm)} mm` }),
          make("code", { class: "cb-kit__sku", text: entry.sku }),
          make("span", {
            class: entry.needsStaffCheck ? "cb-badge cb-badge--warn" : "cb-badge",
            text: entry.adaptorLabel
          })
        ]
      })
    );
    const addButton = (label, includeRear) => {
      const button = make("button", {
        class: "cb-btn cb-btn--primary",
        text: label,
        attrs: { type: "button" }
      });
      button.addEventListener("click", () => {
        button.setAttribute("disabled", "");
        note.textContent = "Adding your blades\u2026";
        deps.addKit(vehicle, includeRear).then(() => {
          note.textContent = "Added. Your blades are in the cart.";
        }).catch(() => {
          note.textContent = "We could not add that kit. Call or email us and we will sort it today.";
        }).finally(() => {
          button.removeAttribute("disabled");
        });
      });
      return button;
    };
    const actions = make("div", { class: "cb-kit__actions" });
    if (view.bound) {
      if (frontKit !== void 0) {
        actions.append(addButton(`Add ${frontKit.label} \xB7 ${money(frontKit.aud)}`, false));
      }
      if (fullKit !== void 0) {
        actions.append(
          make("button", {
            class: "cb-btn cb-btn--secondary",
            text: `Add ${fullKit.label} \xB7 ${money(fullKit.aud)}`,
            attrs: { type: "button", "data-cb-add-rear": "true" }
          })
        );
        const full = actions.lastElementChild;
        if (full instanceof HTMLElement) {
          full.addEventListener("click", () => {
            deps.addKit(vehicle, true).catch(() => {
              note.textContent = "We could not add that kit. Call or email us and we will sort it today.";
            });
          });
        }
      }
    } else {
      const call = kitCall(index, view);
      if (call !== null) {
        actions.append(
          make("a", {
            class: "cb-btn cb-btn--primary",
            text: call.label,
            attrs: { href: call.href }
          })
        );
        if (call.kind === "request") {
          notice.textContent = call.notice;
        }
      }
    }
    if (frontKit !== void 0) {
      note.textContent = `From ${money(frontKit.aud)} AUD, delivered in Australia.`;
    }
    const card = make("div", {
      class: "cb-kit",
      children: [
        make("p", { class: "cb-eyebrow", text: "Exact fit" }),
        make("h3", { class: "cb-kit__title", text: vehicle.label }),
        make("p", { class: "cb-kit__sizes", text: sizeSummary(view) }),
        make("ul", { class: "cb-kit__lines", children: lineItems }),
        view.staffCheck ? make("p", {
          class: "cb-note cb-note--warn",
          text: "Our team confirms this adaptor before the order ships, at no extra cost."
        }) : null,
        actions,
        note,
        notice.textContent === "" ? null : notice
      ]
    });
    return card;
  }
  function showFinderStatus(message) {
    for (const status of qsa("[data-cb-status]")) {
      status.textContent = message;
      show(status, true);
    }
  }
  function mountFinder(index, deps) {
    const suggestions = [];
    const seen = /* @__PURE__ */ new Set();
    for (const vehicle of index.vehicles) {
      const label = `${vehicle.make} ${vehicle.model}`;
      if (seen.has(label)) {
        continue;
      }
      seen.add(label);
      suggestions.push({ label, make: vehicle.make, model: vehicle.model });
    }
    suggestions.sort((a, b) => a.label.localeCompare(b.label));
    const makes = listMakes(index);
    for (const root of qsa("[data-cb-finder]")) {
      if (root.dataset["cbMounted"] === "true") {
        continue;
      }
      setData(root, "cbMounted", "true");
      const makeSelect = qs("[data-cb-make]", root);
      const modelSelect = qs("[data-cb-model]", root);
      const yearSelect = qs("[data-cb-year]", root);
      const result = qs("[data-cb-result]", root);
      const search = qs("[data-cb-search]", root);
      const list = qs("[data-cb-suggestions]", root);
      const form = qs("[data-cb-finder-form]", root);
      if (makeSelect === null || modelSelect === null || yearSelect === null || result === null) {
        continue;
      }
      const makePlaceholder = makeSelect.dataset["cbPlaceholder"] ?? "Make";
      const modelPlaceholder = modelSelect.dataset["cbPlaceholder"] ?? "Model";
      const yearPlaceholder = yearSelect.dataset["cbPlaceholder"] ?? "Year";
      const clearResult = () => {
        show(result, false);
        result.replaceChildren();
      };
      const showVehicle = (vehicle) => {
        if (vehicle === null) {
          clearResult();
          return;
        }
        result.replaceChildren(renderResult(index, buildKitView(index, vehicle), deps));
        show(result, true);
      };
      const fillModels = (makeName, modelName) => {
        const models = makeName === "" ? [] : listModels(index, makeName);
        fillSelect(modelSelect, models, modelPlaceholder);
        if (modelName !== "" && models.includes(modelName)) {
          modelSelect.value = modelName;
        }
      };
      const fillYears = (year) => {
        const years = modelSelect.value === "" ? [] : listYears(index, makeSelect.value, modelSelect.value);
        fillSelect(yearSelect, years.map(String), yearPlaceholder);
        if (year !== "" && years.map(String).includes(year)) {
          yearSelect.value = year;
        }
      };
      fillSelect(makeSelect, makes, makePlaceholder);
      fillSelect(modelSelect, [], modelPlaceholder);
      fillSelect(yearSelect, [], yearPlaceholder);
      makeSelect.addEventListener("change", () => {
        fillModels(makeSelect.value, "");
        fillYears("");
        clearResult();
      });
      modelSelect.addEventListener("change", () => {
        fillYears("");
        clearResult();
      });
      yearSelect.addEventListener("change", () => {
        const year = Number.parseInt(yearSelect.value, 10);
        showVehicle(
          newestOf(
            findVehicles(index, {
              make: makeSelect.value,
              model: modelSelect.value,
              year: Number.isNaN(year) ? null : year
            })
          )
        );
      });
      form?.addEventListener("submit", (event) => {
        event.preventDefault();
        const year = Number.parseInt(yearSelect.value, 10);
        showVehicle(
          newestOf(
            findVehicles(index, {
              make: makeSelect.value,
              model: modelSelect.value,
              year: Number.isNaN(year) ? null : year
            })
          )
        );
        result.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
      const choose = (makeName, modelName, year = "") => {
        if (!makes.includes(makeName)) {
          return;
        }
        makeSelect.value = makeName;
        fillModels(makeName, modelName);
        fillYears(year);
        const chosen = Number.parseInt(yearSelect.value, 10);
        showVehicle(
          newestOf(
            findVehicles(index, {
              make: makeName,
              model: modelSelect.value,
              year: Number.isNaN(chosen) ? null : chosen
            })
          )
        );
      };
      if (search !== null && list !== null) {
        const hideList = () => {
          list.replaceChildren();
          show(list, false);
        };
        search.addEventListener("input", () => {
          const term = search.value.trim().toLowerCase();
          list.replaceChildren();
          if (term.length < 2) {
            hideList();
            return;
          }
          const matches2 = suggestions.filter((entry) => entry.label.toLowerCase().includes(term)).slice(0, 8);
          if (matches2.length === 0) {
            hideList();
            return;
          }
          list.append(
            ...matches2.map(
              (entry) => make("li", {
                children: [
                  make("button", {
                    class: "cb-suggestion",
                    text: entry.label,
                    attrs: { type: "button", "data-cb-make-pick": entry.make, "data-cb-model-pick": entry.model }
                  })
                ]
              })
            )
          );
          show(list, true);
        });
        onClick(list, (event) => {
          const target = event.target;
          if (!(target instanceof Element)) {
            return;
          }
          const button = target.closest("[data-cb-make-pick]");
          if (button === null) {
            return;
          }
          search.value = "";
          hideList();
          choose(button.dataset["cbMakePick"] ?? "", button.dataset["cbModelPick"] ?? "");
          result.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
      }
      for (const chip of qsa("[data-cb-chip]", root)) {
        onClick(chip, () => {
          choose(chip.dataset["cbMake"] ?? "", chip.dataset["cbModel"] ?? "");
          result.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
      }
      document.addEventListener(FIND_MAKE_EVENT, (event) => {
        if (!(event instanceof CustomEvent)) {
          return;
        }
        const detail = event.detail;
        if (typeof detail !== "object" || detail === null) {
          return;
        }
        const makeName = Reflect.get(detail, "make");
        const modelName = Reflect.get(detail, "model");
        choose(typeof makeName === "string" ? makeName : "", typeof modelName === "string" ? modelName : "");
        root.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      if (root.dataset["cbReadParams"] === "true") {
        const params = new URLSearchParams(window.location.search);
        const wantedMake = params.get("make") ?? "";
        const wantedModel = params.get("model") ?? "";
        if (wantedMake !== "") {
          choose(wantedMake, wantedModel);
        }
      }
    }
  }

  // src/makes.ts
  function mountMakes(index) {
    const roots = qsa("[data-cb-makes]");
    if (roots.length === 0) {
      return;
    }
    const makes = listMakes(index);
    const modelCount = /* @__PURE__ */ new Map();
    for (const makeName of makes) {
      modelCount.set(makeName, listModels(index, makeName).length);
    }
    for (const root of roots) {
      if (root.dataset["cbMounted"] === "true") {
        continue;
      }
      setData(root, "cbMounted", "true");
      const list = qs("[data-cb-makes-list]", root);
      const count = qs("[data-cb-makes-count]", root);
      const finderPage = data(root, "cbFinderPage") || "/pages/shop-by-make";
      if (count !== null) {
        count.textContent = String(makes.length);
      }
      if (list === null) {
        continue;
      }
      list.replaceChildren(
        ...makes.map(
          (makeName) => make("li", {
            class: "cb-makes__item",
            children: [
              make("button", {
                class: "cb-makes__button",
                attrs: { type: "button", "data-cb-make-link": makeName },
                children: [
                  make("span", { class: "cb-makes__name", text: makeName }),
                  make("span", {
                    class: "cb-makes__meta",
                    text: `${String(modelCount.get(makeName) ?? 0)} models`
                  })
                ]
              })
            ]
          })
        )
      );
      show(list, true);
    }
    onClick(document, (event) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const button = target.closest("[data-cb-make-link]");
      if (button === null) {
        return;
      }
      const makeName = data(button, "cbMakeLink");
      if (makeName === "") {
        return;
      }
      const finder = qs("[data-cb-finder]");
      if (finder === null) {
        const root = qs("[data-cb-makes]");
        const page = root === null ? "/pages/shop-by-make" : data(root, "cbFinderPage");
        window.location.assign(`${page === "" ? "/pages/shop-by-make" : page}?make=${encodeURIComponent(makeName)}`);
        return;
      }
      document.dispatchEvent(new CustomEvent(FIND_MAKE_EVENT, { detail: { make: makeName } }));
    });
  }

  // src/product-page.ts
  function isRecord2(value) {
    return typeof value === "object" && value !== null;
  }
  function readVariant(raw) {
    if (!isRecord2(raw)) {
      return null;
    }
    const id = raw["id"];
    const title = raw["title"];
    const price = raw["price"];
    if (typeof id !== "number" || typeof title !== "string" || typeof price !== "number") {
      return null;
    }
    return { id, title, price };
  }
  function readPayload(raw) {
    if (!isRecord2(raw)) {
      return null;
    }
    const variantsRaw = raw["variants"];
    if (!Array.isArray(variantsRaw)) {
      return null;
    }
    const variants = [];
    for (const entry of variantsRaw) {
      const variant = readVariant(entry);
      if (variant !== null) {
        variants.push(variant);
      }
    }
    return {
      variants,
      fitmentId: typeof raw["fitmentId"] === "string" ? raw["fitmentId"] : "",
      handle: typeof raw["handle"] === "string" ? raw["handle"] : ""
    };
  }
  function kitKeyOf(title) {
    const lowered = title.toLowerCase();
    if (lowered.includes("rear only")) {
      return "rear";
    }
    if (lowered.includes("rear")) {
      return "front-rear";
    }
    return "front";
  }
  function resolveVehicle(index, payload) {
    const wanted = new URLSearchParams(window.location.search).get("car") ?? payload.fitmentId;
    if (wanted !== "") {
      const byId = index.vehicles.find((vehicle) => vehicle.id === wanted);
      if (byId !== void 0) {
        return byId;
      }
    }
    if (payload.handle !== "") {
      const byHandle = index.vehicles.find((vehicle) => kitHandle(vehicle) === payload.handle);
      if (byHandle !== void 0) {
        return byHandle;
      }
    }
    return null;
  }
  function renderSizes(view) {
    const rows = view.lines.map(
      (line) => make("tr", {
        children: [
          make("th", { text: line.position, attrs: { scope: "row" } }),
          make("td", { text: `${String(line.sizeIn)} in` }),
          make("td", { text: `${String(line.mm)} mm` }),
          make("td", { children: [make("code", { text: line.sku })] }),
          make("td", {
            children: [
              make("span", {
                class: line.needsStaffCheck ? "cb-badge cb-badge--warn" : "cb-badge",
                text: line.adaptorLabel
              })
            ]
          })
        ]
      })
    );
    return make("table", {
      class: "cb-sizes",
      children: [
        make("caption", {
          class: "cb-sizes__caption",
          text: `Blades in the box for ${view.vehicle.label}`
        }),
        make("thead", {
          children: [
            make("tr", {
              children: [
                make("th", { text: "Position", attrs: { scope: "col" } }),
                make("th", { text: "Length", attrs: { scope: "col" } }),
                make("th", { text: "Metric", attrs: { scope: "col" } }),
                make("th", { text: "SKU", attrs: { scope: "col" } }),
                make("th", { text: "Connector", attrs: { scope: "col" } })
              ]
            })
          ]
        }),
        make("tbody", { children: rows })
      ]
    });
  }
  var DIAGRAM_ROWS = { driver: 0, passenger: 1, rear: 2 };
  var DIAGRAM_MAX_IN = 28;
  var DIAGRAM_WIDTH = 300;
  function renderDiagram(view) {
    const line = (position) => {
      const found = view.lines.find((entry) => entry.position === position);
      return found === void 0 ? null : {
        sizeIn: found.sizeIn,
        mm: found.mm,
        label: position === "Driver" ? "Front driver" : position === "Passenger" ? "Front passenger" : "Rear"
      };
    };
    const rows = {
      driver: line("Driver"),
      passenger: line("Passenger"),
      rear: line("Rear")
    };
    for (const [name, row] of Object.entries(rows)) {
      const group = qs(`[data-cb-diagram-row="${name}"]`);
      if (group === null) {
        continue;
      }
      if (row === null) {
        group.setAttribute("hidden", "");
        continue;
      }
      group.removeAttribute("hidden");
      const width = row.sizeIn <= 0 ? 0 : Math.round(Math.min(1, row.sizeIn / DIAGRAM_MAX_IN) * DIAGRAM_WIDTH);
      group.querySelector("[data-cb-diagram-bar]")?.setAttribute("width", String(width));
      const label = group.querySelector("[data-cb-diagram-label]");
      if (label !== null) {
        label.textContent = row.label;
      }
      const value = group.querySelector("[data-cb-diagram-value]");
      if (value !== null) {
        value.textContent = `${String(row.sizeIn)} in / ${String(row.mm)} mm`;
      }
      const index = DIAGRAM_ROWS[name] ?? 0;
      group.setAttribute("transform", `translate(0 ${String(index * 46)})`);
    }
  }
  function renderPickSlip(view) {
    const rows = view.lines.map(
      (line) => make("tr", {
        children: [
          make("td", { text: line.position }),
          make("td", { children: [make("code", { text: line.sku })] }),
          make("td", { text: `${String(line.sizeIn)} in / ${String(line.mm)} mm` }),
          make("td", { text: line.adaptorCode === "" ? "TBC" : line.adaptorCode.toUpperCase() })
        ]
      })
    );
    return make("div", {
      class: "cb-pickslip",
      children: [
        make("p", {
          class: "cb-pickslip__ref",
          text: `Pick for ${view.vehicle.label} \xB7 warehouse AUD`
        }),
        make("table", {
          class: "cb-sizes cb-sizes--tight",
          children: [
            make("thead", {
              children: [
                make("tr", {
                  children: [
                    make("th", { text: "Position", attrs: { scope: "col" } }),
                    make("th", { text: "SKU", attrs: { scope: "col" } }),
                    make("th", { text: "Length", attrs: { scope: "col" } }),
                    make("th", { text: "Adaptor", attrs: { scope: "col" } })
                  ]
                })
              ]
            }),
            make("tbody", { children: rows })
          ]
        })
      ]
    });
  }
  function renderKitImage(view) {
    const url = view.frontAdaptor?.kitImageUrl;
    const visual = qs("[data-cb-product] [data-cb-kit-image]");
    if (url === null || url === void 0 || visual === null) {
      return;
    }
    visual.replaceChildren(
      make("img", {
        class: "cb-product__image",
        attrs: { src: url, alt: `${view.vehicle.label} wiper blade kit`, loading: "lazy" }
      })
    );
  }
  function embedUrlFor(url) {
    const youtube = /(?:youtube\.com\/watch\?v=|youtu\.be\/)([A-Za-z0-9_-]{6,})/.exec(url);
    const id = youtube?.[1];
    if (id !== void 0) {
      return `https://www.youtube.com/embed/${id}`;
    }
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" ? parsed.toString() : null;
    } catch {
      return null;
    }
  }
  function renderVideo(view) {
    const slot = qs("[data-cb-video]");
    if (slot === null) {
      return;
    }
    const adaptor = view.frontAdaptor;
    const label = qs("[data-cb-video-label]");
    if (label !== null && adaptor !== null) {
      label.textContent = `${adaptor.label} fitting`;
    }
    if (adaptor === null || adaptor.videoUrl === null) {
      return;
    }
    const embed = embedUrlFor(adaptor.videoUrl);
    if (embed === null) {
      return;
    }
    const frame = make("iframe", {
      class: "cb-video__frame",
      attrs: {
        src: embed,
        title: `${adaptor.label} fitting video`,
        loading: "lazy",
        allowfullscreen: "true",
        referrerpolicy: "strict-origin-when-cross-origin",
        allow: "accelerometer; encrypted-media; picture-in-picture"
      }
    });
    slot.replaceChildren(frame);
  }
  function renderRelated(index, view, finderPage) {
    const list = qs("[data-cb-related]");
    if (list === null) {
      return;
    }
    const models = [
      ...new Set(
        index.vehicles.filter((vehicle) => vehicle.make === view.vehicle.make && vehicle.model !== view.vehicle.model).map((vehicle) => vehicle.model)
      )
    ].sort((a, b) => a.localeCompare(b));
    if (models.length === 0) {
      show(list, false);
      return;
    }
    list.replaceChildren(
      ...models.map(
        (model) => make("li", {
          children: [
            make("a", {
              class: "cb-related__link",
              text: model,
              attrs: {
                href: `${finderPage}?make=${encodeURIComponent(view.vehicle.make)}&model=${encodeURIComponent(model)}`
              }
            })
          ]
        })
      )
    );
    show(list, true);
  }
  function renderVehicleName(view) {
    for (const node of qsa("[data-cb-vehicle-name]")) {
      node.textContent = view.vehicle.label;
    }
  }
  function renderKitCards(view, variants) {
    const container = qs("[data-cb-kits]");
    if (container === null) {
      return;
    }
    const variantFor = (key) => variants.find((variant) => kitKeyOf(variant.title) === key);
    const priceFor = (key) => {
      const variant = variantFor(key);
      if (variant !== void 0) {
        return variant.price;
      }
      return view.kits.find((kit) => kit.key === key)?.aud ?? 0;
    };
    const detailFor = (key) => {
      const kit = view.kits.find((entry) => entry.key === key);
      if (kit === void 0) {
        return "";
      }
      return `${String(kit.lineCount)} blade${kit.lineCount === 1 ? "" : "s"}`;
    };
    const cards = [];
    for (const kit of view.kits) {
      const variant = variantFor(kit.key);
      const rearOnly = kit.key === "rear";
      if (!rearOnly && !view.bound && variant === void 0) {
        continue;
      }
      const locked = rearOnly && !view.bound;
      const inputId = `cb-kit-${kit.key}`;
      const checked = cards.length === 0 && !locked;
      cards.push(
        make("div", {
          class: locked ? "cb-kit-card cb-kit-card--locked" : "cb-kit-card",
          children: [
            make("input", {
              class: "cb-kit-card__input",
              attrs: {
                type: "radio",
                name: "id",
                id: inputId,
                value: variant === void 0 ? "" : String(variant.id),
                "data-cb-kit-key": kit.key,
                ...checked ? { checked: "checked" } : {},
                ...locked ? { disabled: "disabled" } : {}
              }
            }),
            make("label", {
              class: "cb-kit-card__body",
              attrs: { for: inputId },
              children: [
                make("span", { class: "cb-kit-card__title", text: KIT_LABELS[kit.key] }),
                make("span", {
                  class: "cb-kit-card__meta",
                  text: locked ? "Ships with the front and rear kit for now" : detailFor(kit.key)
                }),
                make("span", { class: "cb-kit-card__price", text: money(priceFor(kit.key)) })
              ]
            })
          ]
        })
      );
    }
    container.replaceChildren(...cards);
  }
  function mountProductPage(index, deps) {
    const root = qs("[data-cb-product]");
    if (root === null || root.dataset["cbMounted"] === "true") {
      return;
    }
    root.dataset["cbMounted"] = "true";
    const payload = readPayload(
      (() => {
        const source = qs("[data-cb-product-json]", root);
        if (source === null) {
          return null;
        }
        try {
          return JSON.parse(source.textContent ?? "null");
        } catch {
          return null;
        }
      })()
    );
    if (payload === null) {
      return;
    }
    const vehicle = resolveVehicle(index, payload);
    if (vehicle === null) {
      return;
    }
    const view = buildKitView(index, vehicle);
    const finderPage = data(root, "cbFinderPage") || "/pages/shop-by-make";
    const title = qs("[data-cb-kit-title]");
    if (title !== null) {
      title.textContent = `Wiper Blades for ${vehicle.label}`;
    }
    const sizes = qs("[data-cb-kit-sizes]");
    if (sizes !== null) {
      sizes.replaceChildren(renderSizes(view));
    }
    renderDiagram(view);
    renderVehicleName(view);
    renderKitCards(view, payload.variants);
    renderKitImage(view);
    renderVideo(view);
    renderRelated(index, view, finderPage);
    const adaptorLabel = qs("[data-cb-adaptor-label]");
    if (adaptorLabel !== null) {
      adaptorLabel.textContent = view.frontAdaptor?.label ?? "Needs staff check";
    }
    const adaptorCode = qs("[data-cb-adaptor-code]");
    if (adaptorCode !== null) {
      adaptorCode.textContent = view.frontAdaptor === null ? "TBC" : view.frontAdaptor.code.toUpperCase();
    }
    show(qs("[data-cb-staff-check]"), view.staffCheck);
    const status = qs("[data-cb-status]");
    const say = (message) => {
      if (status !== null) {
        status.textContent = message;
        show(status, true);
      }
    };
    const price = qs("[data-cb-price]");
    const selectedKey = () => {
      const checked = qs('[data-cb-kits] input[name="id"]:checked', root);
      const key = checked?.dataset["cbKitKey"];
      return key === "front-rear" || key === "rear" ? key : "front";
    };
    const selectedVariantId = () => {
      const checked = qs('[data-cb-kits] input[name="id"]:checked', root);
      const parsed = Number.parseInt(checked?.value ?? "", 10);
      return Number.isInteger(parsed) ? parsed : 0;
    };
    const showPrice = () => {
      if (price === null) {
        return;
      }
      const key = selectedKey();
      const variant = payload.variants.find((entry) => kitKeyOf(entry.title) === key);
      const amount = variant?.price ?? view.kits.find((kit) => kit.key === key)?.aud ?? 0;
      price.textContent = money(amount);
    };
    const kits = qs("[data-cb-kits]", root);
    kits?.addEventListener("change", () => {
      showPrice();
      renderPickSlipInto(view, selectedKey());
    });
    showPrice();
    const payloadFor = (key) => {
      if (view.bound && key !== "rear") {
        return buildCartAdd(index, vehicle, { includeRear: key === "front-rear" }).payload;
      }
      if (view.bound) {
        return buildRearAdd(index, vehicle).payload;
      }
      const isPageVehicle = payload.fitmentId === vehicle.id || payload.handle === kitHandle(vehicle);
      if (!isPageVehicle) {
        return null;
      }
      return buildKitProductAdd(view, selectedVariantId(), key).payload;
    };
    const form = qs("[data-cb-form]", root);
    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      const key = selectedKey();
      let body = null;
      try {
        body = payloadFor(key);
      } catch {
        say("This kit is not open for online ordering yet. Use Find Your Car and we will take you to the right kit.");
        return;
      }
      if (body === null) {
        say("Open this kit from its own page to order it. Find your car and we will take you there.");
        return;
      }
      const button = qs("[data-cb-add]", root);
      button?.setAttribute("disabled", "");
      say("Adding your blades\u2026");
      postCartAdd(body).then(() => {
        say("Added. Your blades are in the cart.");
        deps.refreshCart();
        deps.openCart();
      }).catch(() => {
        say("We could not add that kit just now. Please try again or email us and we will sort it today.");
      }).finally(() => {
        button?.removeAttribute("disabled");
      });
    });
    renderPickSlipInto(view, view.kits.some((kit) => kit.key === "front-rear") ? "front-rear" : "front");
  }
  function renderPickSlipInto(view, key = "front-rear") {
    const body = qs("[data-cb-pick-slip-body]");
    if (body === null) {
      return;
    }
    const kit = view.kits.find((entry) => entry.key === key) ?? view.kits[0];
    const lines = kit === void 0 ? view.lines : view.lines.filter((line) => kit.skus.includes(line.sku));
    body.replaceChildren(
      renderPickSlip({ ...view, lines }),
      make("p", {
        class: "cb-pickslip__total",
        text: `Kit subtotal ${money(kit?.aud ?? 0)} AUD`
      })
    );
  }

  // src/index.ts
  function needsIndex() {
    return document.querySelector("[data-cb-finder],[data-cb-makes],[data-cb-product]") !== null;
  }
  function indexUrl() {
    const url = readIndexUrl();
    if (url === null) {
      throw new Error("the theme layout published no cb-fitment-index-url meta tag");
    }
    return url;
  }
  async function loadIndex() {
    return loadFitmentIndex(indexUrl());
  }
  function boot() {
    if (typeof document === "undefined") {
      return;
    }
    const drawer = createCartDrawer();
    const addKit = async (vehicle, includeRear) => {
      const index = await loadIndex();
      const result = buildCartAdd(index, vehicle, { includeRear });
      await postCartAdd(result.payload);
      drawer.refresh();
      drawer.open();
    };
    const api = {
      findVehicles,
      listMakes,
      listModels,
      listYears,
      buildCartAdd,
      loadIndex: () => loadIndex(),
      addToCart: async (vehicle, includeRear) => {
        const index = await loadIndex();
        const result = buildCartAdd(index, vehicle, { includeRear });
        await postCartAdd(result.payload);
        drawer.refresh();
        drawer.open();
        return result;
      }
    };
    window.ClickBlades = api;
    const start = () => {
      if (!needsIndex()) {
        return;
      }
      loadIndex().then((index) => {
        mountMakes(index);
        mountFinder(index, {
          addKit,
          onError: (message) => drawer.fail(message)
        });
        mountProductPage(index, {
          openCart: drawer.open,
          refreshCart: drawer.refresh
        });
      }).catch(() => {
        const message = "We could not load the vehicle list. Refresh the page, or call us and we will find your blades.";
        showFinderStatus(message);
        drawer.fail(message);
      });
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", start, { once: true });
    } else {
      start();
    }
  }
  boot();
})();
