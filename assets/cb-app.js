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
  var KIT_PILL_LABELS = {
    front: "Front only kit",
    "front-rear": "Front + rear kit",
    rear: "Rear only kit"
  };
  var BLADE_STYLE_LABELS = {
    standard: "Standard Beam",
    spray: "Spray Wiper"
  };
  function parseBladeStyle(raw) {
    return (raw ?? "").trim().toLowerCase() === "spray" ? "spray" : "standard";
  }
  function kitPillText(key, style) {
    const label = KIT_PILL_LABELS[key];
    if (style === "spray") {
      return `${BLADE_STYLE_LABELS.spray} \xB7 ${label.toLowerCase()}`;
    }
    return label;
  }
  function pickSlipStyleLine(style) {
    return `Blade style: ${BLADE_STYLE_LABELS[style]}`;
  }
  function readAdaptor(index, position, code) {
    return index.adaptors[adaptorKeyFor(position, code)] ?? null;
  }
  function readPrice(index, sku) {
    return index.skuCatalog[sku]?.priceAud ?? 0;
  }
  function frontSkuForStyle(index, sku, sizeIn, style) {
    if (style !== "spray") {
      return sku;
    }
    const wetSku = `${String(sizeIn)}-WET`;
    return Object.hasOwn(index.skuCatalog, wetSku) ? wetSku : sku;
  }
  function isBound(index, sku) {
    const variantId = index.skuCatalog[sku]?.variantId;
    return typeof variantId === "number" && variantId > 0;
  }
  function sumPrices(values) {
    const total = values.reduce((running, value) => running + value, 0);
    return Math.round(total * 100) / 100;
  }
  function buildKitView(index, vehicle, style = "standard") {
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
    const lines = [
      line(
        "Driver",
        "front",
        front.driver.in,
        front.driver.mm,
        frontSkuForStyle(index, front.driver.sku, front.driver.in, style),
        frontAdaptor
      )
    ];
    if (front.kind === "pair") {
      lines.push(
        line(
          "Passenger",
          "front",
          front.passenger.in,
          front.passenger.mm,
          frontSkuForStyle(index, front.passenger.sku, front.passenger.in, style),
          frontAdaptor
        )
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
    if (rearLines.length > 0 && style !== "spray") {
      kits.push({
        key: "front-rear",
        label: KIT_LABELS["front-rear"],
        aud: sumPrices(lines.map((entry) => entry.priceAud)),
        skus: lines.map((entry) => entry.sku),
        lineCount: lines.length
      });
    }
    const buyableLines = style === "spray" ? frontLines : lines;
    return {
      vehicle,
      lines,
      frontAdaptor,
      rearAdaptor,
      kits,
      bound: buyableLines.every((entry) => isBound(index, entry.sku)),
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

  // src/types.ts
  function isShopifyVariantId(value) {
    return typeof value === "number" && Number.isInteger(value) && value > 0;
  }

  // src/cart.ts
  var CartError = class extends Error {
    constructor(code, detail, status = null) {
      super(`${code}: ${detail}`);
      __publicField(this, "code");
      __publicField(this, "detail");
      /** The HTTP status when a cart POST was rejected, otherwise null. */
      __publicField(this, "status");
      this.name = "CartError";
      this.code = code;
      this.detail = detail;
      this.status = status;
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
        `cart add rejected with ${String(response.status)}; the variant may not be imported yet`,
        response.status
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
  function prefersReducedMotion() {
    return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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
    let openFrame = 0;
    let closeTimer = 0;
    const open = () => {
      if (root === null) {
        return;
      }
      window.clearTimeout(closeTimer);
      window.cancelAnimationFrame(openFrame);
      closeTimer = 0;
      openFrame = 0;
      root.removeAttribute("hidden");
      root.setAttribute("aria-hidden", "false");
      document.body.classList.add("cb-drawer-open");
      readCart();
      void root.offsetWidth;
      openFrame = window.requestAnimationFrame(() => {
        openFrame = 0;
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
      window.cancelAnimationFrame(openFrame);
      window.clearTimeout(closeTimer);
      openFrame = 0;
      root.classList.remove("cb-drawer--open");
      root.setAttribute("aria-hidden", "true");
      document.body.classList.remove("cb-drawer-open");
      closeTimer = window.setTimeout(() => {
        closeTimer = 0;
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

  // src/blade-3d.ts
  var META_NAME = {
    standard: "cb-blade-3d-standard",
    spray: "cb-blade-3d-spray",
    rear: "cb-blade-3d-rear"
  };
  var MODEL_VIEWER_SRC = "https://unpkg.com/@google/model-viewer/dist/model-viewer.min.js";
  var MODEL_VIEWER_ATTR = "data-cb-model-viewer";
  var DEFAULT_CHOICE = { style: "standard", kitKey: "front" };
  var START_X = 14;
  var START_Y = -26;
  var LIMIT_X = 26;
  var LIMIT_Y = 62;
  var KEY_STEP = 8;
  function blade3dVariant(choice) {
    if (choice.kitKey === "rear") {
      return "rear";
    }
    return choice.style === "spray" ? "spray" : "standard";
  }
  function parseBlade3dUrls(read) {
    const one = (name) => (read(name) ?? "").trim();
    return {
      standard: one(META_NAME.standard),
      spray: one(META_NAME.spray),
      rear: one(META_NAME.rear)
    };
  }
  function readBlade3dUrls(root = document) {
    return parseBlade3dUrls((name) => {
      const meta = root.querySelector(`meta[name="${name}"]`);
      return meta === null ? null : meta.getAttribute("content");
    });
  }
  function selectBlade3dUrl(urls, choice) {
    const preferred = blade3dVariant(choice);
    const order = preferred === "standard" ? ["standard"] : [preferred, "standard"];
    for (const variant of order) {
      const url = urls[variant];
      if (url !== "") {
        return url;
      }
    }
    return null;
  }
  function clamp(value, low, high) {
    return Math.min(high, Math.max(low, value));
  }
  function ensureModelViewer() {
    if (document.querySelector(`script[${MODEL_VIEWER_ATTR}]`) !== null) {
      return;
    }
    document.head.append(
      make("script", {
        attrs: { type: "module", src: MODEL_VIEWER_SRC, [MODEL_VIEWER_ATTR]: "true" }
      })
    );
  }
  function bladeLabel(variant) {
    if (variant === "spray") {
      return "Spray Wiper blade";
    }
    return variant === "rear" ? "Rear wiper blade" : "Standard beam blade";
  }
  function jetPin(index) {
    return make("span", {
      class: "cb-blade3d__jet",
      attrs: { "aria-hidden": "true" },
      children: [
        make("span", { class: "cb-blade3d__nozzle" }),
        make("span", { class: "cb-blade3d__spray" }),
        index === 0 ? make("span", { class: "cb-blade3d__pin", text: "Built-in wash jet" }) : null
      ]
    });
  }
  function buildBlade(variant) {
    const blade = make("div", { class: `cb-blade3d__blade cb-blade3d__blade--${variant}` });
    blade.append(
      make("span", { class: "cb-blade3d__spine", attrs: { "aria-hidden": "true" } }),
      make("span", { class: "cb-blade3d__edge", attrs: { "aria-hidden": "true" } }),
      make("span", { class: "cb-blade3d__clip", attrs: { "aria-hidden": "true" } })
    );
    if (variant === "spray") {
      const jets = make("span", { class: "cb-blade3d__jets", attrs: { "aria-hidden": "true" } });
      jets.append(jetPin(0), jetPin(1), jetPin(2));
      blade.append(jets);
    }
    return blade;
  }
  function makeDraggable(scene, rig) {
    let rotateX = START_X;
    let rotateY = START_Y;
    let activePointerId = null;
    let lastX = 0;
    let lastY = 0;
    const paint = () => {
      rig.style.transform = `rotateX(${String(rotateX)}deg) rotateY(${String(rotateY)}deg)`;
    };
    scene.addEventListener("pointerdown", (event) => {
      if (activePointerId !== null) {
        return;
      }
      activePointerId = event.pointerId;
      lastX = event.clientX;
      lastY = event.clientY;
      scene.classList.add("is-dragging");
      scene.setPointerCapture(event.pointerId);
    });
    scene.addEventListener("pointermove", (event) => {
      if (activePointerId !== event.pointerId) {
        return;
      }
      rotateY = clamp(rotateY + (event.clientX - lastX) * 0.45, -LIMIT_Y, LIMIT_Y);
      rotateX = clamp(rotateX - (event.clientY - lastY) * 0.3, -LIMIT_X, LIMIT_X);
      lastX = event.clientX;
      lastY = event.clientY;
      paint();
    });
    const release = (event) => {
      if (activePointerId !== event.pointerId) {
        return;
      }
      activePointerId = null;
      scene.classList.remove("is-dragging");
    };
    scene.addEventListener("pointerup", release);
    scene.addEventListener("pointercancel", release);
    scene.addEventListener("keydown", (event) => {
      const step = {
        ArrowLeft: [-KEY_STEP, 0],
        ArrowRight: [KEY_STEP, 0],
        ArrowUp: [0, -KEY_STEP],
        ArrowDown: [0, KEY_STEP]
      };
      const move = step[event.key];
      if (move === void 0) {
        return;
      }
      event.preventDefault();
      rotateY = clamp(rotateY + move[0], -LIMIT_Y, LIMIT_Y);
      rotateX = clamp(rotateX + move[1], -LIMIT_X, LIMIT_X);
      paint();
    });
    paint();
  }
  function buildScene(choice) {
    const variant = blade3dVariant(choice);
    const label = bladeLabel(variant);
    const rig = make("div", { class: "cb-blade3d__rig" });
    rig.append(buildBlade(variant));
    const scene = make("div", {
      class: "cb-blade3d__scene",
      attrs: {
        tabindex: "0",
        role: "img",
        "aria-label": `${label}. Drag, or use the arrow keys, to rotate the 3D view.`
      },
      children: [rig]
    });
    makeDraggable(scene, rig);
    return make("div", {
      class: "cb-blade3d",
      children: [scene]
    });
  }
  function buildModel(url, choice) {
    ensureModelViewer();
    const viewer = document.createElement("model-viewer");
    viewer.className = "cb-blade3d__model";
    viewer.setAttribute("src", url);
    viewer.setAttribute("alt", `Interactive 3D ${bladeLabel(blade3dVariant(choice))}`);
    viewer.setAttribute("camera-controls", "");
    if (!prefersReducedMotion()) {
      viewer.setAttribute("auto-rotate", "");
    }
    viewer.setAttribute("touch-action", "pan-y");
    viewer.setAttribute("shadow-intensity", "1");
    viewer.setAttribute("loading", "lazy");
    return make("div", { class: "cb-blade3d", children: [viewer] });
  }
  function renderHost(host, urls, choice) {
    const url = selectBlade3dUrl(urls, choice);
    host.replaceChildren(url === null ? buildScene(choice) : buildModel(url, choice));
  }
  function mountBlade3d() {
    let choice = DEFAULT_CHOICE;
    const inert = {
      select: (next) => {
        choice = next;
      },
      choice: () => choice
    };
    if (typeof document === "undefined") {
      return inert;
    }
    const urls = readBlade3dUrls(document);
    const hosts = qsa("[data-cb-blade-3d]");
    if (hosts.length === 0) {
      return inert;
    }
    const paint = () => {
      for (const host of hosts) {
        renderHost(host, urls, choice);
      }
    };
    const select = (next) => {
      choice = next;
      paint();
    };
    for (const tab of qsa("[data-cb-blade-3d-tab]")) {
      tab.addEventListener("click", () => {
        const variant = tab.dataset["cbBlade3dTab"];
        if (variant === "spray") {
          select({ style: "spray", kitKey: "front" });
        } else if (variant === "rear") {
          select({ style: "standard", kitKey: "rear" });
        } else {
          select({ style: "standard", kitKey: "front" });
        }
        for (const other of qsa("[data-cb-blade-3d-tab]")) {
          const active = other === tab;
          other.setAttribute("aria-selected", active ? "true" : "false");
          other.classList.toggle("cb-tabs__tab--active", active);
        }
      });
    }
    const panel = document.querySelector("[data-cb-blade-3d-panel]");
    const kitGroup = document.querySelector("[data-cb-stage-kit]");
    const setView = (threeD) => {
      if (panel !== null) {
        panel.toggleAttribute("hidden", !threeD);
      }
      if (kitGroup !== null) {
        kitGroup.toggleAttribute("hidden", threeD);
      }
      for (const tile of qsa("[data-cb-stage-view]")) {
        const active = tile.dataset["cbStageView"] === "3d" === threeD;
        tile.classList.toggle("cb-thumb-tile--active", active);
        if (active) {
          tile.setAttribute("aria-current", "true");
        } else {
          tile.removeAttribute("aria-current");
        }
      }
    };
    for (const opener of qsa("[data-cb-stage-view]")) {
      opener.addEventListener("click", () => {
        setView(opener.dataset["cbStageView"] === "3d");
      });
    }
    paint();
    return { select, choice: () => choice };
  }

  // src/contact.ts
  function contactMessage(prefill) {
    if (prefill.reason !== "out-of-stock") {
      return "";
    }
    const vehicle = prefill.vehicle.trim();
    return vehicle === "" ? "Please notify me when these wiper blades are back in stock." : `Please notify me when wiper blades for ${vehicle} are back in stock.`;
  }
  function readContactPrefill(search) {
    const params = new URLSearchParams(search);
    const requested = params.get("contact") === "1" || params.get("contact") === "true";
    const reason = (params.get("reason") ?? "").trim().toLowerCase();
    return {
      requested,
      vehicle: (params.get("vehicle") ?? "").trim(),
      style: parseBladeStyle(params.get("style")),
      reason: reason === "out-of-stock" ? "out-of-stock" : "exact-fit"
    };
  }
  function mountContact(root = document) {
    if (typeof document === "undefined") {
      return;
    }
    const host = qs("[data-cb-contact-host]", root);
    if (host === null) {
      return;
    }
    const prefill = readContactPrefill(window.location.search);
    if (prefill.requested) {
      show(host, true);
      show(qs("[data-cb-search-section]", root), false);
      show(qs("[data-cb-car-preview-host]", root), false);
    }
    const vehicle = qs("[data-cb-contact-vehicle]", root);
    if (vehicle !== null && prefill.vehicle !== "") {
      vehicle.value = prefill.vehicle;
    }
    const style = qs("[data-cb-contact-style]", root);
    if (style !== null) {
      style.value = BLADE_STYLE_LABELS[prefill.style];
    }
    const styleNote = qs("[data-cb-contact-style-note]", root);
    if (styleNote !== null) {
      styleNote.textContent = prefill.style === "spray" ? "Spray Wiper: our team confirms the integrated washer jet fit for your car before dispatch." : "Standard beam blades: our team confirms your exact fit before dispatch.";
    }
    const body = qs("[data-cb-contact-body]", root);
    if (body !== null && prefill.reason === "out-of-stock") {
      body.value = contactMessage(prefill);
    }
  }

  // src/car-images.ts
  var CAR_IMAGE_ENDPOINT = "https://carimagesapi.com/image";
  var CAR_IMAGE_META = "cb-car-images-key";
  var SVG_NS = "http://www.w3.org/2000/svg";
  function readCarImagesKey(root = document) {
    const meta = root.querySelector(`meta[name="${CAR_IMAGE_META}"]`);
    return meta === null ? "" : meta.content.trim();
  }
  function buildCarImageUrl(request) {
    const key = request.key.trim();
    if (key === "") {
      return null;
    }
    const width = Math.max(1, Math.round(request.width ?? 400));
    const pairs = [
      ["make", request.make],
      ["model", request.model],
      ["year", String(Math.round(request.year))],
      ["view", "front34"],
      ["width", String(width)],
      ["format", "webp"],
      ["key", key]
    ];
    const query = pairs.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&");
    return `${CAR_IMAGE_ENDPOINT}?${query}`;
  }
  function vehicleImageUrl(vehicle, key, width = 400) {
    return buildCarImageUrl({
      make: vehicle.make,
      model: vehicle.model,
      year: vehicle.yearTo,
      key,
      width
    });
  }
  function svgNode(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) {
      node.setAttribute(name, value);
    }
    return node;
  }
  function carSilhouette(label) {
    const svg = svgNode("svg", {
      class: "cb-car-thumb__svg",
      viewBox: "0 0 160 80",
      role: "img",
      "aria-label": `${label} silhouette`,
      focusable: "false"
    });
    svg.append(
      svgNode("ellipse", {
        cx: "80",
        cy: "70",
        rx: "62",
        ry: "5",
        fill: "var(--cb-blue-soft)"
      }),
      svgNode("path", {
        d: "M14 60c1-8 6-12 14-13l16-2 10-12c3-4 8-6 13-6h20c7 0 12 2 16 7l9 11 16 3c8 2 12 7 12 14v2H14z",
        fill: "currentColor"
      }),
      svgNode("path", {
        d: "M58 32l7-8c2-2 5-3 8-3h15c4 0 7 1 10 4l6 7z",
        fill: "var(--cb-surface)",
        opacity: "0.9"
      }),
      svgNode("path", {
        d: "M94 21v11",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        opacity: "0.5"
      }),
      svgNode("circle", { cx: "46", cy: "60", r: "10", fill: "currentColor" }),
      svgNode("circle", { cx: "46", cy: "60", r: "4", fill: "var(--cb-surface)" }),
      svgNode("circle", { cx: "118", cy: "60", r: "10", fill: "currentColor" }),
      svgNode("circle", { cx: "118", cy: "60", r: "4", fill: "var(--cb-surface)" })
    );
    return svg;
  }
  function createCarThumb(vehicle, key, width = 240, eager = false) {
    const container = make("div", {
      class: "cb-car-thumb",
      attrs: { "data-cb-car-thumb-size": String(width) }
    });
    const url = vehicleImageUrl(vehicle, key, width);
    if (url === null) {
      container.append(carSilhouette(vehicle.label));
      return container;
    }
    const height = Math.round(width * 0.5);
    const image = make("img", {
      class: "cb-car-thumb__image",
      attrs: {
        src: url,
        alt: vehicle.label,
        width: String(width),
        height: String(height),
        loading: eager ? "eager" : "lazy",
        ...eager ? { fetchpriority: "high" } : {},
        decoding: "async"
      }
    });
    if (eager) {
      image.fetchPriority = "high";
    }
    image.addEventListener(
      "error",
      () => {
        image.replaceWith(carSilhouette(vehicle.label));
      },
      { once: true }
    );
    container.append(image);
    return container;
  }

  // src/preview.ts
  function previewPageHref(vehicle) {
    return `/search?car=${encodeURIComponent(vehicle.id)}`;
  }

  // src/stock.ts
  var DEFAULT_OUT_OF_STOCK_MESSAGE = "Temporarily out of stock for this vehicle. Leave your details and our Australian team will let you know as soon as it is back.";
  var SIZE_RULE = /^(front|rear)\s*:\s*(\d+(?:\.\d+)?)$/i;
  function parseStockEntries(raw) {
    const entries = [];
    for (const line of (raw ?? "").split(/\r\n|\r|\n|\|/)) {
      const trimmedLine = line.trim();
      if (trimmedLine === "" || trimmedLine.startsWith("#")) {
        continue;
      }
      for (const part of trimmedLine.split(",")) {
        const entry = part.trim();
        if (entry === "" || entry.startsWith("#")) {
          continue;
        }
        entries.push(entry);
      }
    }
    return entries;
  }
  function parseStockConfig(raw = {}) {
    return {
      cars: parseStockEntries(raw.cars),
      skus: parseStockEntries(raw.skus),
      note: (raw.note ?? "").trim()
    };
  }
  function metaContent(root, name) {
    const meta = root.querySelector(`meta[name="${name}"]`);
    if (meta === null) {
      return "";
    }
    return meta.getAttribute("content") ?? "";
  }
  function readStockConfig(root = document) {
    return parseStockConfig({
      cars: metaContent(root, "cb-oos-cars"),
      skus: metaContent(root, "cb-oos-skus"),
      note: metaContent(root, "cb-oos-note")
    });
  }
  function outOfStockMessage(config) {
    const note = config.note.trim();
    return note === "" ? DEFAULT_OUT_OF_STOCK_MESSAGE : note;
  }
  function tokensOf(value) {
    return value.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((token) => token !== "");
  }
  function containsTokens(target, rule) {
    if (rule.length === 0 || rule.length > target.length) {
      return false;
    }
    for (let start = 0; start <= target.length - rule.length; start += 1) {
      let matched = true;
      for (let offset = 0; offset < rule.length; offset += 1) {
        if (target[start + offset] !== rule[offset]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        return true;
      }
    }
    return false;
  }
  function isVehicleOutOfStock(vehicle, config) {
    const id = vehicle.id.trim().toLowerCase();
    const labelTokens = tokensOf(vehicle.label);
    const identityTokens = tokensOf(`${vehicle.make} ${vehicle.model}`);
    for (const rule of config.cars) {
      if (rule.trim().toLowerCase() === id) {
        return true;
      }
      const ruleTokens = tokensOf(rule);
      if (containsTokens(labelTokens, ruleTokens) || containsTokens(identityTokens, ruleTokens)) {
        return true;
      }
    }
    return false;
  }
  function shopifyUnavailable(payload) {
    if (payload === null || payload === void 0) {
      return false;
    }
    if (payload.available === false) {
      return true;
    }
    if ((payload.tags ?? []).some((tag) => tag.trim().toLowerCase().includes("out-of-stock"))) {
      return true;
    }
    const selectedId = payload.selectedVariantId;
    if (selectedId !== void 0 && selectedId > 0) {
      const selected = (payload.variants ?? []).find((variant) => variant.id === selectedId);
      if (selected?.available === false) {
        return true;
      }
    }
    return false;
  }
  function hasManualSkuRule(lines, entries) {
    for (const entry of entries) {
      const lowered = entry.trim().toLowerCase();
      const sizeRule = SIZE_RULE.exec(entry.trim());
      const wantedRole = sizeRule?.[1]?.toLowerCase();
      const wantedSize = sizeRule === null ? Number.NaN : Number(sizeRule[2]);
      for (const line of lines) {
        if (line.sku.trim().toLowerCase() === lowered) {
          return true;
        }
        if ((wantedRole === "front" || wantedRole === "rear") && Number.isFinite(wantedSize) && line.role === wantedRole && line.sizeIn === wantedSize) {
          return true;
        }
      }
    }
    return false;
  }
  function checkKitStock(vehicle, kitLines, config, shopifyPayload = null) {
    const message = outOfStockMessage(config);
    if (isVehicleOutOfStock(vehicle, config)) {
      return { available: false, reason: "manual-car", message };
    }
    if (shopifyUnavailable(shopifyPayload)) {
      return { available: false, reason: "shopify-unavailable", message };
    }
    if (hasManualSkuRule(kitLines, config.skus)) {
      return { available: false, reason: "manual-sku", message };
    }
    return { available: true };
  }

  // src/finder.ts
  var FIND_MAKE_EVENT = "cb:find-make";
  var NEEDS_MAKE_AND_MODEL = "Choose your make and model first.";
  var NO_FITMENT = "No blades listed for that car yet. Call or email us and we will match them today.";
  function finderChoice(index, query) {
    if (query.make.trim() === "" || query.model.trim() === "") {
      return { kind: "needs-choice" };
    }
    const vehicles = newestFirst(
      findVehicles(index, { make: query.make, model: query.model, year: query.year })
    );
    const only = onlyMatch(vehicles);
    if (only !== null) {
      return { kind: "vehicle", vehicle: only, vehicles };
    }
    return vehicles.length === 0 ? { kind: "none" } : { kind: "generations", vehicles };
  }
  function newestFirst(vehicles) {
    return vehicles.slice().sort(
      (a, b) => b.yearTo - a.yearTo || b.yearFrom - a.yearFrom || a.label.localeCompare(b.label)
    );
  }
  function onlyMatch(vehicles) {
    return vehicles.length === 1 ? vehicles[0] ?? null : null;
  }
  function fillSelect(select, values, placeholder) {
    const blank = make("option", { text: placeholder, attrs: { value: "" } });
    select.replaceChildren(
      blank,
      ...values.map((value) => make("option", { text: value, attrs: { value } }))
    );
  }
  function showFinderStatus(message) {
    for (const status of qsa("[data-cb-status]")) {
      status.textContent = message;
      show(status, true);
    }
  }
  function mountFinder(index, deps = {}) {
    const navigate = deps.navigate ?? ((href) => {
      window.location.assign(href);
    });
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
    const stockConfig = readStockConfig();
    for (const root of qsa("[data-cb-finder]")) {
      if (root.dataset["cbMounted"] === "true") {
        continue;
      }
      setData(root, "cbMounted", "true");
      const makeSelect = qs("[data-cb-make]", root);
      const modelSelect = qs("[data-cb-model]", root);
      const yearSelect = qs("[data-cb-year]", root);
      const status = qs("[data-cb-status]", root);
      const search = qs("[data-cb-search]", root);
      const list = qs("[data-cb-suggestions]", root);
      const form = qs("[data-cb-finder-form]", root);
      const yearVisual = qs("[data-cb-year-visual]", root);
      const carImageKey = readCarImagesKey();
      if (makeSelect === null || modelSelect === null || yearSelect === null) {
        continue;
      }
      const makePlaceholder = makeSelect.dataset["cbPlaceholder"] ?? "Make";
      const modelPlaceholder = modelSelect.dataset["cbPlaceholder"] ?? "Model";
      const yearPlaceholder = yearSelect.dataset["cbPlaceholder"] ?? "Year";
      const say = (message) => {
        if (status === null) {
          return;
        }
        status.textContent = message;
        show(status, message !== "");
      };
      const openVehicle = (vehicle) => {
        say("");
        navigate(previewPageHref(vehicle));
      };
      const currentChoice = () => {
        const year = Number.parseInt(yearSelect.value, 10);
        return finderChoice(index, {
          make: makeSelect.value,
          model: modelSelect.value,
          year: Number.isNaN(year) ? null : year
        });
      };
      const generationsNow = () => {
        const choice = currentChoice();
        return choice.kind === "vehicle" || choice.kind === "generations" ? choice.vehicles : [];
      };
      const renderGenerations = (vehicles = generationsNow()) => {
        if (yearVisual === null) {
          return;
        }
        if (vehicles.length === 0) {
          yearVisual.replaceChildren();
          show(yearVisual, false);
          return;
        }
        yearVisual.replaceChildren(
          ...vehicles.map(
            (vehicle) => make("li", {
              class: "cb-generation__item",
              children: [
                make("a", {
                  class: "cb-generation",
                  attrs: { href: previewPageHref(vehicle), "data-cb-generation": vehicle.id },
                  children: [
                    make("span", {
                      class: "cb-generation__body",
                      children: [
                        make("span", { class: "cb-generation__name", text: vehicle.label }),
                        make("span", {
                          class: "cb-generation__sizes",
                          text: sizeSummary(buildKitView(index, vehicle))
                        }),
                        ...isVehicleOutOfStock(vehicle, stockConfig) ? [make("span", { class: "cb-badge cb-badge--oos", text: "Out of stock" })] : []
                      ]
                    }),
                    createCarThumb(vehicle, carImageKey, 96)
                  ]
                })
              ]
            })
          )
        );
        show(yearVisual, true);
      };
      const fillModels = (makeName, modelName) => {
        const models = makeName === "" ? [] : listModels(index, makeName);
        fillSelect(modelSelect, models, modelPlaceholder);
        if (modelName !== "" && models.includes(modelName)) {
          modelSelect.value = modelName;
        }
      };
      const fillYears = () => {
        const years = modelSelect.value === "" ? [] : listYears(index, makeSelect.value, modelSelect.value);
        fillSelect(yearSelect, years.map(String), yearPlaceholder);
        renderGenerations();
      };
      fillSelect(makeSelect, makes, makePlaceholder);
      fillSelect(modelSelect, [], modelPlaceholder);
      fillSelect(yearSelect, [], yearPlaceholder);
      renderGenerations();
      makeSelect.addEventListener("change", () => {
        fillModels(makeSelect.value, "");
        fillYears();
        say("");
      });
      modelSelect.addEventListener("change", () => {
        fillYears();
        say("");
      });
      yearSelect.addEventListener("change", () => {
        say("");
        const choice = currentChoice();
        if (choice.kind === "vehicle") {
          openVehicle(choice.vehicle);
          return;
        }
        renderGenerations(choice.kind === "generations" ? choice.vehicles : []);
      });
      form?.addEventListener("submit", (event) => {
        event.preventDefault();
        const choice = currentChoice();
        if (choice.kind === "needs-choice") {
          say(NEEDS_MAKE_AND_MODEL);
          (makeSelect.value === "" ? makeSelect : modelSelect).focus();
          return;
        }
        say("");
        if (choice.kind === "vehicle") {
          openVehicle(choice.vehicle);
          return;
        }
        if (choice.kind === "none") {
          say(NO_FITMENT);
          return;
        }
        renderGenerations(choice.vehicles);
        yearVisual?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "nearest" });
      });
      const choose = (makeName, modelName) => {
        if (!makes.includes(makeName)) {
          return;
        }
        say("");
        makeSelect.value = makeName;
        fillModels(makeName, modelName);
        fillYears();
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
          const matched = suggestions.filter((entry) => entry.label.toLowerCase().includes(term)).slice(0, 8);
          if (matched.length === 0) {
            hideList();
            return;
          }
          list.append(
            ...matched.map(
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
          yearVisual?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "nearest" });
        });
      }
      for (const chip of qsa("[data-cb-chip]", root)) {
        onClick(chip, () => {
          choose(chip.dataset["cbMake"] ?? "", chip.dataset["cbModel"] ?? "");
          yearVisual?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "nearest" });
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
        root.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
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

  // src/header-search.ts
  var MAX_HEADER_RESULTS = 8;
  var MIN_TERM_LENGTH = 2;
  var THUMB_WIDTH = 96;
  function normaliseTerm(value) {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  }
  function vehicleText(vehicle) {
    return normaliseTerm(
      [vehicle.make, vehicle.model, vehicle.series, vehicle.body].filter((part) => part !== "").join(" ")
    );
  }
  function matchesTerm(vehicle, tokens, text) {
    const words = text.split(" ");
    return tokens.every((token) => {
      if (/^\d{4}$/.test(token)) {
        const year = Number.parseInt(token, 10);
        return year >= vehicle.yearFrom && year <= vehicle.yearTo;
      }
      return words.some(
        (word) => word === token || token.length >= 3 && word.startsWith(token)
      );
    });
  }
  function rankOf(vehicle, term, text) {
    const identity = normaliseTerm(`${vehicle.make} ${vehicle.model}`);
    if (identity === term) {
      return 0;
    }
    if (identity.startsWith(term)) {
      return 1;
    }
    return text.startsWith(term) ? 2 : 3;
  }
  function matchVehicles(index, query, limit = MAX_HEADER_RESULTS) {
    const term = normaliseTerm(query);
    if (term.length < MIN_TERM_LENGTH) {
      return [];
    }
    const tokens = term.split(" ").filter((token) => token !== "");
    const scored = [];
    for (const vehicle of index.vehicles) {
      const text = vehicleText(vehicle);
      if (!matchesTerm(vehicle, tokens, text)) {
        continue;
      }
      scored.push({ vehicle, rank: rankOf(vehicle, term, text) });
    }
    scored.sort(
      (a, b) => a.rank - b.rank || b.vehicle.yearTo - a.vehicle.yearTo || b.vehicle.yearFrom - a.vehicle.yearFrom || a.vehicle.label.localeCompare(b.vehicle.label)
    );
    return scored.slice(0, Math.max(0, limit)).map((entry) => entry.vehicle);
  }
  function resultRow(index, vehicle, key, stockConfig) {
    const summary = sizeSummary(buildKitView(index, vehicle));
    const button = make("button", {
      class: "cb-header-result",
      attrs: { type: "button", "data-cb-header-pick": vehicle.id }
    });
    button.append(
      createCarThumb(vehicle, key, THUMB_WIDTH),
      make("span", {
        class: "cb-header-result__body",
        children: [
          make("span", { class: "cb-header-result__name", text: vehicle.label }),
          make("span", { class: "cb-header-result__sizes", text: summary }),
          ...isVehicleOutOfStock(vehicle, stockConfig) ? [make("span", { class: "cb-badge cb-badge--oos", text: "Out of stock" })] : []
        ]
      })
    );
    return make("li", { class: "cb-header-result__item", children: [button] });
  }
  function arrowNav(event, buttons) {
    const current = document.activeElement;
    const at = buttons.findIndex((button) => button === current);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      (buttons[at + 1] ?? buttons[0])?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      (buttons[at - 1] ?? buttons[buttons.length - 1])?.focus();
    }
  }
  function mountHeaderSearch(index) {
    const form = qs("[data-cb-header-search]");
    const input = qs("[data-cb-header-input]");
    const list = qs("[data-cb-header-results]");
    if (form === null || input === null || list === null || form.dataset["cbMounted"] === "true") {
      return;
    }
    form.dataset["cbMounted"] = "true";
    const key = readCarImagesKey();
    const stockConfig = readStockConfig();
    let shown = [];
    const close = () => {
      shown = [];
      list.replaceChildren();
      show(list, false);
    };
    const open = (query) => {
      const matches2 = matchVehicles(index, query);
      shown = matches2;
      if (matches2.length === 0) {
        close();
        return;
      }
      list.replaceChildren(...matches2.map((vehicle) => resultRow(index, vehicle, key, stockConfig)));
      show(list, true);
    };
    const go = (vehicle) => {
      close();
      input.value = "";
      window.location.assign(previewPageHref(vehicle));
    };
    input.addEventListener("input", () => {
      open(input.value);
    });
    input.addEventListener("focus", () => {
      if (input.value.trim().length >= MIN_TERM_LENGTH) {
        open(input.value);
      }
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        close();
        return;
      }
      if (event.key === "ArrowDown") {
        const first = qs("button", list);
        if (first !== null) {
          event.preventDefault();
          first.focus();
        }
      }
    });
    list.addEventListener("keydown", (event) => {
      const buttons = [...list.querySelectorAll("button")];
      if (event.key === "Escape") {
        input.focus();
        close();
        return;
      }
      arrowNav(event, buttons);
    });
    onClick(list, (event) => {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const button = target.closest("[data-cb-header-pick]");
      if (button === null) {
        return;
      }
      const vehicle = shown.find((entry) => entry.id === button.dataset["cbHeaderPick"]);
      if (vehicle !== void 0) {
        go(vehicle);
      }
    });
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const term = input.value.trim();
      if (term === "") {
        window.location.assign("/search");
        return;
      }
      const matches2 = matchVehicles(index, term);
      const only = matches2.length === 1 ? matches2[0] : void 0;
      if (only !== void 0) {
        go(only);
        return;
      }
      close();
      window.location.assign(`/search?q=${encodeURIComponent(term)}`);
    });
    document.addEventListener("click", (event) => {
      const target = event.target;
      if (target instanceof Node && (form.contains(target) || list.contains(target))) {
        return;
      }
      close();
    });
  }
  function mountHeaderSearchToggle() {
    const toggle = qs("[data-cb-header-search-toggle]");
    const panel = qs("[data-cb-header-search-panel]");
    const input = qs("[data-cb-header-input]");
    if (toggle === null || panel === null || input === null || toggle.dataset["cbMounted"] === "true") {
      return;
    }
    toggle.dataset["cbMounted"] = "true";
    const results = qs("[data-cb-header-results]");
    const isOpen = () => !panel.hidden;
    const setOpen = (open, returnFocus) => {
      show(panel, open);
      toggle.setAttribute("aria-expanded", String(open));
      if (open) {
        input.focus();
        return;
      }
      results?.replaceChildren();
      show(results, false);
      if (returnFocus) {
        toggle.focus();
      }
    };
    onClick(toggle, () => {
      setOpen(!isOpen(), false);
    });
    onClick(qs("[data-cb-header-search-close]", panel), () => {
      setOpen(false, true);
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && isOpen()) {
        setOpen(false, true);
      }
    });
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
        ...makes.map((makeName) => {
          const countForMake = modelCount.get(makeName) ?? 0;
          return make("li", {
            class: "cb-makes__item",
            children: [
              make("button", {
                class: "cb-makes__button",
                attrs: { type: "button", "data-cb-make-link": makeName },
                children: [
                  make("span", { class: "cb-makes__name", text: makeName }),
                  make("span", {
                    class: "cb-makes__meta",
                    text: `${String(countForMake)} ${countForMake === 1 ? "model" : "models"}`
                  })
                ]
              })
            ]
          });
        })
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
  var PRODUCT_CAR_IMAGE_WIDTH = 640;
  var KIT_CHOOSER_LABELS = {
    front: "Front Only",
    "front-rear": "Front + Rear",
    rear: "Rear Only"
  };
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
    const compareAt = raw["compareAt"];
    const available = raw["available"];
    return {
      id,
      title,
      price,
      compareAt: typeof compareAt === "number" && compareAt > price ? compareAt : 0,
      available: typeof available === "boolean" ? available : null
    };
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
    const tagsRaw = raw["tags"];
    const tags = Array.isArray(tagsRaw) ? tagsRaw.filter((tag) => typeof tag === "string") : [];
    const available = raw["available"];
    return {
      available: typeof available === "boolean" ? available : null,
      tags,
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
    const requestedId = new URLSearchParams(window.location.search).get("car")?.trim() ?? "";
    if (requestedId !== "") {
      const byId = index.vehicles.find((vehicle) => vehicle.id === requestedId);
      if (byId !== void 0) {
        return { vehicle: byId, requestedId, matchedRequest: true };
      }
    }
    if (payload.fitmentId !== "") {
      const byFitment = index.vehicles.find((vehicle) => vehicle.id === payload.fitmentId);
      if (byFitment !== void 0) {
        return { vehicle: byFitment, requestedId, matchedRequest: false };
      }
    }
    if (payload.handle !== "") {
      const byHandle = index.vehicles.find((vehicle) => kitHandle(vehicle) === payload.handle);
      if (byHandle !== void 0) {
        return { vehicle: byHandle, requestedId, matchedRequest: false };
      }
    }
    return { vehicle: null, requestedId, matchedRequest: false };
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
    return make("div", {
      class: "cb-sizes__scroll",
      children: [
        make("table", {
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
        })
      ]
    });
  }
  var DIAGRAM_MAX_IN = 28;
  var DIAGRAM_WIDTH = 292;
  var DIAGRAM_VIEWBOX_WIDTH = 300;
  var DIAGRAM_BASE_Y = 34;
  var DIAGRAM_ROW_GAP = 46;
  var DIAGRAM_VIEWBOX_ONE_ROW = "0 0 300 58";
  var DIAGRAM_VIEWBOX_FRONT_ONLY = "0 0 300 105";
  var DIAGRAM_VIEWBOX_WITH_REAR = "0 0 300 150";
  var BLADE_PHOTO_META = {
    standard: "cb-blade-photo-standard",
    spray: "cb-blade-photo-spray",
    rear: "cb-blade-photo-rear"
  };
  function parseBladePhotoUrls(read) {
    const one = (name) => (read(name) ?? "").trim();
    return {
      standard: one(BLADE_PHOTO_META.standard),
      spray: one(BLADE_PHOTO_META.spray),
      rear: one(BLADE_PHOTO_META.rear)
    };
  }
  function readBladePhotoUrls(root = document) {
    return parseBladePhotoUrls((name) => {
      const meta = root.querySelector(`meta[name="${name}"]`);
      return meta === null ? null : meta.getAttribute("content");
    });
  }
  function readClipPhotoMap(root = document) {
    const source = root.querySelector("[data-cb-clip-photos]");
    if (source === null) {
      return {};
    }
    let parsed;
    try {
      parsed = JSON.parse(source.textContent ?? "null");
    } catch {
      return {};
    }
    if (!isRecord2(parsed)) {
      return {};
    }
    const map = {};
    for (const [label, url] of Object.entries(parsed)) {
      if (typeof url === "string" && url.trim() !== "") {
        map[label] = url.trim();
      }
    }
    return map;
  }
  function clipPhotoForLabel(label, map) {
    const wanted = (label ?? "").trim().toLowerCase();
    if (wanted === "") {
      return "";
    }
    for (const [key, value] of Object.entries(map)) {
      if (key.trim().toLowerCase() === wanted) {
        return value.trim();
      }
    }
    return "";
  }
  function selectBladePhotoUrl(photos, style, isRear) {
    if (isRear) {
      return photos.rear;
    }
    return style === "spray" ? photos.spray || photos.standard : photos.standard;
  }
  function bladePhotoWidthPercent(sizeIn) {
    return Math.round(Math.max(25, Math.min(100, sizeIn / DIAGRAM_MAX_IN * 100)));
  }
  function diagramLinesForKit(view, key) {
    const visible = view.lines.filter((line) => {
      if (key === "front") {
        return line.role === "front";
      }
      if (key === "rear") {
        return line.role === "rear";
      }
      return true;
    });
    return visible.map((line) => {
      const row = line.position === "Driver" ? "driver" : line.position === "Passenger" ? "passenger" : "rear";
      return {
        row,
        position: line.position,
        sizeIn: line.sizeIn,
        mm: line.mm,
        label: row === "driver" ? "Front driver" : row === "passenger" ? "Front passenger" : "Rear",
        isRear: row === "rear"
      };
    });
  }
  function bladeCurveGeometry(sizeIn, isRear) {
    const width = sizeIn <= 0 ? 0 : Math.max(48, Math.round(Math.min(1, sizeIn / DIAGRAM_MAX_IN) * DIAGRAM_WIDTH));
    const x0 = (DIAGRAM_VIEWBOX_WIDTH - width) / 2;
    const x1 = x0 + width;
    const xm = DIAGRAM_VIEWBOX_WIDTH / 2;
    const arch = Math.max(4, Math.min(8, Math.round(width * 0.032)));
    const topControlY = DIAGRAM_BASE_Y - arch - 4;
    const bottomControlY = DIAGRAM_BASE_Y - arch + 1;
    const edgeControlY = DIAGRAM_BASE_Y - arch + 3;
    const peakY = (DIAGRAM_BASE_Y + topControlY) / 2;
    const clipWidth = isRear ? 20 : 26;
    const clipHeight = isRear ? 6 : 7;
    return {
      beamPath: width <= 0 ? "" : `M ${String(x0)} ${String(DIAGRAM_BASE_Y)} Q ${String(xm)} ${String(topControlY)} ${String(x1)} ${String(DIAGRAM_BASE_Y)} L ${String(x1 - 2)} ${String(DIAGRAM_BASE_Y + 3)} Q ${String(xm)} ${String(bottomControlY)} ${String(x0 + 2)} ${String(DIAGRAM_BASE_Y + 3)} Z`,
      edgePath: width <= 0 ? "" : `M ${String(x0 + 3)} ${String(DIAGRAM_BASE_Y + 4)} Q ${String(xm)} ${String(edgeControlY)} ${String(x1 - 3)} ${String(DIAGRAM_BASE_Y + 4)}`,
      clipX: Math.round((xm - clipWidth / 2) * 10) / 10,
      clipY: Math.round((peakY - 5) * 10) / 10,
      clipWidth,
      clipHeight
    };
  }
  var SVG_NS2 = "http://www.w3.org/2000/svg";
  function svgNode2(tag, attrs) {
    const node = document.createElementNS(SVG_NS2, tag);
    for (const [name, value] of Object.entries(attrs)) {
      node.setAttribute(name, value);
    }
    return node;
  }
  function inlineBladeSvg(line) {
    const curve = bladeCurveGeometry(line.sizeIn, line.isRear);
    const svg = svgNode2("svg", {
      class: "cb-bladediagram cb-bladediagram--inline",
      viewBox: "0 18 300 26",
      "aria-hidden": "true",
      focusable: "false"
    });
    svg.append(
      svgNode2("path", { class: "cb-bladediagram__beam", d: curve.beamPath }),
      svgNode2("path", { class: "cb-bladediagram__edge", d: curve.edgePath }),
      svgNode2("rect", {
        class: "cb-bladediagram__clip",
        x: String(curve.clipX),
        y: String(curve.clipY),
        width: String(curve.clipWidth),
        height: String(curve.clipHeight),
        rx: "2"
      })
    );
    return svg;
  }
  function renderBladePhotos(visible, style) {
    const svg = qs("[data-cb-product] .cb-bladediagram");
    const host = qs("[data-cb-product] [data-cb-diagram-photos]");
    if (svg === null || host === null) {
      return false;
    }
    const photos = readBladePhotoUrls();
    const rows = visible.map((line) => ({
      line,
      url: selectBladePhotoUrl(photos, style, line.isRear)
    }));
    if (rows.length === 0 || rows.every((row) => row.url === "")) {
      host.hidden = true;
      host.replaceChildren();
      svg.style.display = "";
      return false;
    }
    host.replaceChildren(
      ...rows.map(({ line, url }) => {
        let visual;
        if (url === "") {
          visual = inlineBladeSvg(line);
        } else {
          const img = make("img", {
            class: "cb-bladediagram__photo",
            attrs: {
              src: url,
              alt: `${line.label} ${String(line.sizeIn)} inch wiper blade`,
              loading: "eager"
            }
          });
          img.style.width = `${String(bladePhotoWidthPercent(line.sizeIn))}%`;
          visual = img;
        }
        return make("div", {
          class: "cb-bladediagram-photos__row",
          attrs: { "data-cb-diagram-photo-row": line.row },
          children: [
            make("div", {
              class: "cb-bladediagram-photos__head",
              children: [
                make("span", { class: "cb-bladediagram__label", text: line.label }),
                make("span", {
                  class: "cb-bladediagram__value",
                  text: `${String(line.sizeIn)} in / ${String(line.mm)} mm`
                })
              ]
            }),
            visual
          ]
        });
      })
    );
    host.hidden = false;
    svg.style.display = "none";
    return true;
  }
  function renderDiagram(view, key, style) {
    const diagram = qs("[data-cb-product] .cb-bladediagram");
    const visible = diagramLinesForKit(view, key);
    const visibleRows = /* @__PURE__ */ new Map();
    visible.forEach((line, index) => {
      visibleRows.set(line.row, { line, index });
    });
    const allRows = ["driver", "passenger", "rear"];
    for (const name of allRows) {
      const group = qs(`[data-cb-product] [data-cb-diagram-row="${name}"]`);
      if (group === null) {
        continue;
      }
      const entry = visibleRows.get(name);
      if (entry === void 0) {
        group.setAttribute("hidden", "");
        group.style.display = "none";
        continue;
      }
      group.removeAttribute("hidden");
      group.style.display = "";
      const { line, index } = entry;
      const curve = bladeCurveGeometry(line.sizeIn, line.isRear);
      group.querySelector("[data-cb-diagram-beam]")?.setAttribute("d", curve.beamPath);
      group.querySelector("[data-cb-diagram-edge]")?.setAttribute("d", curve.edgePath);
      const clip = group.querySelector("[data-cb-diagram-clip]");
      if (clip !== null) {
        clip.setAttribute("x", String(curve.clipX));
        clip.setAttribute("y", String(curve.clipY));
        clip.setAttribute("width", String(curve.clipWidth));
        clip.setAttribute("height", String(curve.clipHeight));
      }
      const label = group.querySelector("[data-cb-diagram-label]");
      if (label !== null) {
        label.textContent = line.label;
      }
      const value = group.querySelector("[data-cb-diagram-value]");
      if (value !== null) {
        value.textContent = `${String(line.sizeIn)} in / ${String(line.mm)} mm`;
      }
      group.setAttribute("transform", `translate(0 ${String(index * DIAGRAM_ROW_GAP)})`);
    }
    const viewBox = visible.length >= 3 ? DIAGRAM_VIEWBOX_WITH_REAR : visible.length === 2 ? DIAGRAM_VIEWBOX_FRONT_ONLY : DIAGRAM_VIEWBOX_ONE_ROW;
    diagram?.setAttribute("viewBox", viewBox);
    const kitImageUrl = view.frontAdaptor?.kitImageUrl;
    const hasAdaptorKitImage = kitImageUrl !== null && kitImageUrl !== void 0 && kitImageUrl !== "";
    if (!hasAdaptorKitImage) {
      renderBladePhotos(visible, style);
    }
  }
  function renderStageSizes(view, key) {
    const host = qs("[data-cb-stage-sizes]");
    if (host === null) {
      return;
    }
    const lines = diagramLinesForKit(view, key);
    host.replaceChildren(
      ...lines.map(
        (line) => make("span", {
          class: "cb-stage__size",
          text: `${line.position} ${String(line.sizeIn)} in / ${String(line.mm)} mm`
        })
      )
    );
    show(host, lines.length > 0);
  }
  function renderKitPill(key, style) {
    const pill = qs("[data-cb-kit-pill]");
    if (pill !== null) {
      pill.textContent = kitPillText(key, style);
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
        make("div", {
          class: "cb-sizes__scroll",
          children: [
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
  function renderAdaptorPhoto(view, clipPhotoMap) {
    const photo = qs("[data-cb-product] [data-cb-adaptor-photo]");
    const svg = qs("[data-cb-product] [data-cb-adaptor-svg]");
    if (photo === null || svg === null) {
      return;
    }
    const label = view.frontAdaptor?.label ?? "";
    const url = clipPhotoForLabel(label, clipPhotoMap);
    if (url === "") {
      photo.hidden = true;
      photo.removeAttribute("src");
      photo.setAttribute("alt", "");
      svg.removeAttribute("hidden");
      svg.style.display = "";
      return;
    }
    photo.setAttribute("src", url);
    photo.setAttribute("alt", `${label} wiper adaptor clip`);
    photo.hidden = false;
    svg.setAttribute("hidden", "");
    svg.style.display = "none";
  }
  function renderVideo(view, clipPhotoMap) {
    const slot = qs("[data-cb-video]");
    if (slot === null) {
      return;
    }
    const adaptor = view.frontAdaptor;
    const embed = adaptor !== null && adaptor.videoUrl !== null ? embedUrlFor(adaptor.videoUrl) : null;
    const tileLabel = qs("[data-cb-video-tile-label]");
    if (tileLabel !== null) {
      tileLabel.textContent = embed === null ? "Fitting Guide" : "Installation Video";
    }
    if (adaptor !== null && embed !== null) {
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
      return;
    }
    const heading = adaptor === null ? "Adaptor fitting" : adaptor.label;
    const photoUrl = adaptor === null ? "" : clipPhotoForLabel(adaptor.label, clipPhotoMap);
    const children = [];
    if (photoUrl !== "") {
      children.push(
        make("img", {
          class: "cb-video__photo",
          attrs: {
            src: photoUrl,
            alt: `${heading} wiper adaptor clip`,
            loading: "lazy"
          }
        })
      );
    }
    children.push(
      make("p", {
        class: "cb-video__placeholder-title",
        text: heading,
        attrs: { "data-cb-video-label": "" }
      }),
      make("p", {
        class: "cb-note",
        text: "No tools. Click the blade onto the arm and lower it by hand."
      })
    );
    slot.replaceChildren(
      make("div", {
        class: photoUrl === "" ? "cb-video__placeholder" : "cb-video__placeholder cb-video__placeholder--photo",
        children
      })
    );
  }
  function renderFittingSteps(view) {
    const list = qs("[data-cb-fitting-steps]");
    if (list !== null) {
      const front = view.frontAdaptor;
      const rear = view.rearAdaptor;
      const frontName = front === null ? "front connector" : `${front.label} (${front.code.toUpperCase()})`;
      const steps = [
        `Lift the wiper arm off the glass and press the release tab to slide the old blade off.`,
        `Click the ${frontName} front connector onto the arm until it locks. No tools.`,
        rear === null ? "Lower the blade to the glass and run the wipers once before you drive." : `Repeat at the rear with the ${rear.label} (${rear.code.toUpperCase()}) connector, then run the wipers once.`
      ];
      list.replaceChildren(...steps.map((text) => make("li", { text })));
    }
    const title = qs("[data-cb-fitting-title]");
    if (title !== null) {
      title.textContent = `Fitting guide for ${view.vehicle.label}`;
    }
  }
  function renderSpecs(view) {
    const host = qs("[data-cb-spec-body]");
    if (host === null) {
      return;
    }
    const cards = view.lines.map(
      (line) => make("div", {
        class: "cb-spec",
        children: [
          make("span", { class: "cb-spec__name", text: line.position }),
          make("span", { text: `${String(line.sizeIn)} in / ${String(line.mm)} mm` }),
          make("span", { children: [make("code", { text: line.sku })] })
        ]
      })
    );
    const adaptorCard = (name, code, label) => make("div", {
      class: "cb-spec",
      children: [
        make("span", { class: "cb-spec__name", text: name }),
        make("span", { text: label }),
        make("span", { children: [make("code", { text: code === "" ? "TBC" : code.toUpperCase() })] })
      ]
    });
    cards.push(
      adaptorCard(
        "Front adaptor",
        view.frontAdaptor?.code ?? "",
        view.frontAdaptor?.label ?? "Needs staff check"
      )
    );
    if (view.rearAdaptor !== null) {
      cards.push(adaptorCard("Rear adaptor", view.rearAdaptor.code, view.rearAdaptor.label));
    }
    host.replaceChildren(...cards);
  }
  function renderRelated(index, view, finderPage) {
    const heading = qs("[data-cb-related-heading]");
    if (heading !== null) {
      heading.textContent = `More ${view.vehicle.make} models`;
    }
    const list = qs("[data-cb-related]");
    if (list === null) {
      return;
    }
    const models = [
      ...new Set(
        index.vehicles.filter((vehicle) => vehicle.make === view.vehicle.make && vehicle.model !== view.vehicle.model).map((vehicle) => vehicle.model)
      )
    ].sort((a, b) => a.localeCompare(b));
    const band = qs("[data-cb-related-band]") ?? list.closest(".cb-band");
    if (models.length === 0) {
      show(list, false);
      show(band, false);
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
    show(band, true);
  }
  function renderVehicleName(view) {
    for (const node of qsa("[data-cb-vehicle-name]")) {
      node.textContent = view.vehicle.label;
    }
  }
  function renderBreadcrumb(view, finderPage) {
    const nav = qs("[data-cb-breadcrumb]");
    if (nav === null) {
      return;
    }
    const { make: makeName, model } = view.vehicle;
    nav.replaceChildren(
      make("ol", {
        attrs: { role: "list" },
        children: [
          make("li", {
            children: [make("a", { text: "Home", attrs: { href: "/" } })]
          }),
          make("li", {
            children: [
              make("a", {
                text: makeName,
                attrs: { href: `${finderPage}?make=${encodeURIComponent(makeName)}` }
              })
            ]
          }),
          make("li", {
            children: [
              make("a", {
                text: model,
                attrs: {
                  href: `${finderPage}?make=${encodeURIComponent(makeName)}&model=${encodeURIComponent(model)}`
                }
              })
            ]
          }),
          make("li", {
            text: `${makeName} ${model} Wipers`,
            attrs: { "aria-current": "page" }
          })
        ]
      })
    );
  }
  function renderVehicleCard(view) {
    const thumb = qs("[data-cb-car-thumb]");
    if (thumb !== null) {
      thumb.replaceChildren(
        createCarThumb(view.vehicle, readCarImagesKey(), PRODUCT_CAR_IMAGE_WIDTH, true)
      );
    }
    const title = qs("[data-cb-vehicle-card-title]");
    if (title !== null) {
      title.textContent = view.vehicle.label;
    }
  }
  function featureCarImageUrl(vehicle, key, hasCustomPhoto) {
    if (hasCustomPhoto) {
      return null;
    }
    return vehicleImageUrl(vehicle, key, PRODUCT_CAR_IMAGE_WIDTH);
  }
  function renderFeatureCarPhoto(view) {
    const img = qs("[data-cb-feature-car-img]");
    const media = qs("[data-cb-feature-car-media]");
    if (img === null || media === null || img.dataset["cbFeatureCarCustom"] === "true") {
      return;
    }
    const url = featureCarImageUrl(view.vehicle, readCarImagesKey(), false);
    if (url === null) {
      return;
    }
    const fallbackSrc = img.dataset["cbFallbackSrc"] ?? img.getAttribute("src") ?? "";
    img.dataset["cbFallbackSrc"] = fallbackSrc;
    img.addEventListener(
      "error",
      () => {
        img.src = fallbackSrc;
        media.classList.remove("cb-feature-card__media--car");
        delete img.dataset["cbFeatureCarLive"];
      },
      { once: true }
    );
    img.src = url;
    img.alt = `${view.vehicle.label} ready for Australian roads`;
    img.dataset["cbFeatureCarLive"] = "true";
    img.loading = "lazy";
    media.classList.add("cb-feature-card__media--car");
  }
  function kitVariantFor(variants, key, style) {
    if (style === "spray" && key !== "rear") {
      return void 0;
    }
    return variants.find((variant) => kitKeyOf(variant.title) === key);
  }
  function resolveKitCartPayload(options) {
    const { index, view, styledVehicle, key, style, isPageVehicle, selectedVariantId } = options;
    if (view.bound && key !== "rear") {
      return buildCartAdd(index, styledVehicle, { includeRear: key === "front-rear" }).payload;
    }
    if (view.bound) {
      return buildRearAdd(index, styledVehicle).payload;
    }
    if (style === "spray" && key !== "rear") {
      return null;
    }
    if (!isPageVehicle) {
      return null;
    }
    return buildKitProductAdd(view, selectedVariantId, key).payload;
  }
  function priceFor(view, variants, key, style) {
    const variant = kitVariantFor(variants, key, style);
    if (variant !== void 0) {
      return variant.price;
    }
    return view.kits.find((kit) => kit.key === key)?.aud ?? 0;
  }
  function chooserLabel(kit) {
    return `${KIT_CHOOSER_LABELS[kit.key]} \xB7 ${money(kit.aud)}`;
  }
  function renderKitChooser(view, variants, preferredKey = "front", style = "standard") {
    const select = qs("[data-cb-kit-select]");
    if (select === null) {
      return;
    }
    select.replaceChildren(
      ...view.kits.map((kit) => {
        const variant = kitVariantFor(variants, kit.key, style);
        return make("option", {
          text: chooserLabel(kit),
          attrs: {
            value: variant === void 0 ? "" : String(variant.id),
            "data-cb-kit-key": kit.key
          }
        });
      })
    );
    const preferred = view.kits.findIndex((kit) => kit.key === preferredKey);
    select.selectedIndex = preferred === -1 ? 0 : preferred;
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
    const resolution = resolveVehicle(index, payload);
    const clipPhotoMap = readClipPhotoMap(root);
    const host = qs("[data-cb-car-preview-host]");
    const searchSection = qs("[data-cb-search-section]");
    if (resolution.vehicle === null) {
      if (resolution.requestedId !== "") {
        show(host, false);
        show(searchSection, true);
        const note = qs("[data-cb-car-preview-note]");
        if (note !== null) {
          note.textContent = `We could not find that car (${resolution.requestedId}). Search by make, model or year below, or use Find Your Car.`;
          show(note, true);
        }
      }
      return;
    }
    const vehicle = resolution.vehicle;
    const finderPage = data(root, "cbFinderPage") || "/pages/shop-by-make";
    let bladeStyle = parseBladeStyle(new URLSearchParams(window.location.search).get("style"));
    let view = buildKitView(index, vehicle, bladeStyle);
    if (resolution.matchedRequest) {
      show(host, true);
      show(searchSection, false);
      show(qs(".cb-faq-section"), false);
      document.documentElement.dataset["cbCarPreview"] = vehicle.id;
    }
    const title = qs("[data-cb-kit-title]");
    if (title !== null) {
      title.textContent = `Wiper Blades for ${vehicle.label}`;
    }
    const sizes = qs("[data-cb-kit-sizes]");
    if (sizes !== null) {
      sizes.replaceChildren(renderSizes(view));
    }
    const select = qs("[data-cb-kit-select]");
    const selectedKey = () => {
      const key = select?.selectedOptions[0]?.dataset["cbKitKey"];
      return key === "front-rear" || key === "rear" ? key : "front";
    };
    renderVehicleName(view);
    renderVehicleCard(view);
    renderFeatureCarPhoto(view);
    renderBreadcrumb(view, finderPage);
    renderSpecs(view);
    renderFittingSteps(view);
    renderKitChooser(view, payload.variants, "front", bladeStyle);
    renderKitImage(view);
    renderDiagram(view, selectedKey(), bladeStyle);
    renderStageSizes(view, selectedKey());
    renderVideo(view, clipPhotoMap);
    renderRelated(index, view, finderPage);
    const adaptorLabel = qs("[data-cb-adaptor-label]");
    if (adaptorLabel !== null) {
      adaptorLabel.textContent = view.frontAdaptor?.label ?? "Needs staff check";
    }
    const adaptorCode = qs("[data-cb-adaptor-code]");
    if (adaptorCode !== null) {
      adaptorCode.textContent = view.frontAdaptor === null ? "TBC" : view.frontAdaptor.code.toUpperCase();
    }
    renderAdaptorPhoto(view, clipPhotoMap);
    show(qs("[data-cb-staff-check]"), view.staffCheck);
    const status = qs("[data-cb-status]");
    const say = (message) => {
      if (status !== null) {
        status.textContent = message;
        show(status, true);
      }
    };
    const price = qs("[data-cb-price]");
    const compare = qs("[data-cb-compare]");
    const save = qs("[data-cb-save]");
    const selectedVariantId = () => {
      const parsed = Number.parseInt(select?.value ?? "", 10);
      return Number.isInteger(parsed) ? parsed : 0;
    };
    const stockConfig = readStockConfig();
    const stockBadge = qs("[data-cb-stock-badge]", root);
    const oosPanel = qs("[data-cb-oos-panel]", root);
    const oosNote = qs("[data-cb-oos-note]", root);
    const oosLink = qs("[data-cb-oos-notify]", root);
    const addButton = qs("[data-cb-add]", root);
    const inStock = qs("[data-cb-in-stock]", root);
    const stickyBar = qs("[data-cb-sticky-atc]", root);
    const stickyPrice = qs("[data-cb-sticky-price]", root);
    const stickyLabel = qs("[data-cb-sticky-label]", root);
    const stickyAdd = qs("[data-cb-sticky-add]", root);
    let currentStock = { available: true };
    let addButtonAbove = false;
    let adding = false;
    let cartRejectedKey = null;
    const syncStickyBar = () => {
      show(stickyBar, addButtonAbove && currentStock.available);
    };
    const linesForKit = (key) => {
      if (key === "front") {
        return view.lines.filter((line) => line.role === "front");
      }
      if (key === "rear") {
        return view.lines.filter((line) => line.role === "rear");
      }
      return view.lines;
    };
    const notifyHref = () => `/search?contact=1&vehicle=${encodeURIComponent(vehicle.label)}&reason=out-of-stock${bladeStyle === "spray" ? "&style=spray" : ""}`;
    const refreshStock = () => {
      const key = selectedKey();
      const checked = checkKitStock(vehicle, linesForKit(key), stockConfig, {
        available: payload.available,
        tags: payload.tags,
        variants: payload.variants,
        selectedVariantId: kitVariantFor(payload.variants, key, bladeStyle)?.id
      });
      const nextStock = !checked.available ? checked : cartRejectedKey === key ? { available: false, reason: "shopify-unavailable", message: outOfStockMessage(stockConfig) } : checked;
      currentStock = nextStock;
      const out = !nextStock.available;
      show(stockBadge, out);
      show(oosPanel, out);
      show(inStock, !out);
      if (!nextStock.available) {
        if (oosNote !== null) {
          oosNote.textContent = nextStock.message;
        }
        if (oosLink !== null) {
          oosLink.setAttribute("href", notifyHref());
        }
        show(status, false);
      }
      if (addButton !== null) {
        addButton.disabled = out || adding;
        if (out) {
          addButton.dataset["cbOos"] = "true";
        } else {
          delete addButton.dataset["cbOos"];
        }
        addButton.textContent = out ? "Out of stock" : "Add to cart";
      }
      if (stickyAdd !== null) {
        stickyAdd.disabled = out || adding;
        if (out) {
          stickyAdd.dataset["cbOos"] = "true";
        } else {
          delete stickyAdd.dataset["cbOos"];
        }
        stickyAdd.textContent = out ? "Out of stock" : "Add to cart";
      }
      syncStickyBar();
    };
    const showPrice = () => {
      const key = selectedKey();
      const amount = priceFor(view, payload.variants, key, bladeStyle);
      if (price !== null) {
        price.textContent = money(amount);
      }
      if (stickyPrice !== null) {
        stickyPrice.textContent = money(amount);
      }
      if (stickyLabel !== null) {
        const kitText = bladeStyle === "spray" ? `${BLADE_STYLE_LABELS.spray} \xB7 ${KIT_CHOOSER_LABELS[key]}` : KIT_CHOOSER_LABELS[key];
        stickyLabel.textContent = `${kitText} \xB7 Free AU shipping`;
      }
      const variant = kitVariantFor(payload.variants, key, bladeStyle);
      const was = variant?.compareAt ?? 0;
      if (compare !== null) {
        compare.textContent = was > amount ? money(was) : "";
        show(compare, was > amount);
      }
      if (save !== null) {
        const saved = was - amount;
        save.textContent = saved > 0 ? `Save ${money(saved)}` : "";
        show(save, saved > 0);
      }
      renderKitPill(key, bladeStyle);
      refreshStock();
    };
    select?.addEventListener("change", () => {
      cartRejectedKey = null;
      showPrice();
      renderDiagram(view, selectedKey(), bladeStyle);
      renderStageSizes(view, selectedKey());
      renderPickSlipInto(view, selectedKey(), bladeStyle);
      deps.blade3d?.select({ style: bladeStyle, kitKey: selectedKey() });
    });
    showPrice();
    const applyBladeStyle = (style) => {
      const keepKey = selectedKey();
      bladeStyle = style;
      view = buildKitView(index, vehicle, style);
      for (const button of qsa("[data-cb-blade-style]")) {
        const active = button.dataset["cbBladeStyle"] === style;
        button.classList.toggle("cb-bladerow__pill--active", active);
        button.setAttribute("aria-pressed", active ? "true" : "false");
      }
      show(qs("[data-cb-spray-callout]"), style === "spray");
      show(qs("[data-cb-spray-media]"), style === "spray");
      const sizesHost = qs("[data-cb-kit-sizes]");
      if (sizesHost !== null) {
        sizesHost.replaceChildren(renderSizes(view));
      }
      renderKitChooser(view, payload.variants, keepKey, style);
      renderDiagram(view, selectedKey(), bladeStyle);
      renderStageSizes(view, selectedKey());
      renderSpecs(view);
      renderAdaptorPhoto(view, clipPhotoMap);
      renderPickSlipInto(view, selectedKey(), style);
      showPrice();
      deps.blade3d?.select({ style, kitKey: selectedKey() });
    };
    for (const button of qsa("[data-cb-blade-style]")) {
      onClick(button, () => {
        applyBladeStyle(parseBladeStyle(button.dataset["cbBladeStyle"]));
      });
    }
    const vehicleForStyle = () => {
      const front = view.vehicle.front;
      const frontLines = view.lines.filter((line) => line.role === "front");
      const driverSku = frontLines[0]?.sku;
      if (bladeStyle === "standard" || driverSku === void 0) {
        return vehicle;
      }
      if (front.kind === "pair") {
        const passengerSku = frontLines[1]?.sku ?? front.passenger.sku;
        return {
          ...vehicle,
          front: {
            ...front,
            driver: { ...front.driver, sku: driverSku },
            passenger: { ...front.passenger, sku: passengerSku }
          }
        };
      }
      return {
        ...vehicle,
        front: {
          ...front,
          driver: { ...front.driver, sku: driverSku }
        }
      };
    };
    const payloadFor = (key) => resolveKitCartPayload({
      index,
      view,
      styledVehicle: vehicleForStyle(),
      key,
      style: bladeStyle,
      isPageVehicle: payload.fitmentId === vehicle.id || payload.handle === kitHandle(vehicle),
      selectedVariantId: selectedVariantId()
    });
    const isStickyVisible = () => stickyBar !== null && stickyBar.getClientRects().length > 0;
    const reveal = (reason, wasStickyVisible = isStickyVisible()) => {
      if (wasStickyVisible) {
        reason?.scrollIntoView({ block: "center" });
      }
    };
    const refuse = (message) => {
      say(message);
      reveal(status);
    };
    const form = qs("[data-cb-form]", root);
    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!currentStock.available) {
        return;
      }
      const key = selectedKey();
      let body = null;
      try {
        body = payloadFor(key);
      } catch {
        refuse("This kit is not open for online ordering yet. Use Find Your Car and we will take you to the right kit.");
        return;
      }
      if (body === null) {
        refuse(
          `This exact ${vehicle.label} kit is not open for online ordering yet. Call or email us and our Australian team will confirm and dispatch it today.`
        );
        return;
      }
      adding = true;
      refreshStock();
      say("Adding your blades\u2026");
      postCartAdd(body).then(() => {
        adding = false;
        refreshStock();
        say("Added. Your blades are in the cart.");
        deps.refreshCart();
        deps.openCart();
      }).catch((error) => {
        adding = false;
        if (error instanceof CartError && error.status === 422) {
          const fromSticky = isStickyVisible();
          cartRejectedKey = key;
          refreshStock();
          reveal(oosPanel, fromSticky);
          return;
        }
        refreshStock();
        refuse("We could not add that kit just now. Please try again or email us and we will sort it today.");
      });
    });
    if (stickyBar !== null && addButton !== null) {
      onClick(stickyAdd, () => {
        addButton.click();
      });
      new IntersectionObserver(
        (entries) => {
          const entry = entries.at(-1);
          if (entry !== void 0) {
            addButtonAbove = !entry.isIntersecting && entry.boundingClientRect.bottom < 0;
            syncStickyBar();
          }
        },
        { rootMargin: "0px 0px 100000px 0px" }
      ).observe(addButton);
    }
    const modal = qs("[data-cb-video-modal]");
    const openVideo = qs("[data-cb-video-open]");
    if (modal !== null && openVideo !== null && typeof modal.showModal === "function") {
      onClick(openVideo, () => {
        modal.showModal();
      });
      onClick(qs("[data-cb-video-close]"), () => {
        modal.close();
      });
      modal.addEventListener("click", (event) => {
        if (event.target === modal) {
          modal.close();
        }
      });
    }
    renderPickSlipInto(view, selectedKey());
    applyBladeStyle(bladeStyle);
  }
  function renderPickSlipInto(view, key, style = "standard") {
    const body = qs("[data-cb-pick-slip-body]");
    if (body === null) {
      return;
    }
    const kit = view.kits.find((entry) => entry.key === key) ?? view.kits[0];
    const lines = kit === void 0 ? view.lines : view.lines.filter((line) => kit.skus.includes(line.sku));
    body.replaceChildren(
      renderPickSlip({ ...view, lines }),
      make("p", { class: "cb-pickslip__style", text: pickSlipStyleLine(style) }),
      make("p", {
        class: "cb-pickslip__total",
        text: `Kit subtotal ${money(kit?.aud ?? 0)} AUD`
      })
    );
  }

  // src/rain-slider.ts
  function mountRainSlider() {
    for (const root of qsa("[data-cb-rain-slider]")) {
      const range = qs("[data-cb-rain-range]", root);
      if (range === null || root.dataset["cbMounted"] === "true") {
        continue;
      }
      setData(root, "cbMounted", "true");
      const sync = () => {
        root.style.setProperty("--cb-wipe-pos", `${range.value}%`);
      };
      range.addEventListener("input", sync);
      sync();
    }
  }

  // src/index.ts
  function needsIndex() {
    return document.querySelector(
      "[data-cb-finder],[data-cb-makes],[data-cb-product],[data-cb-header-search],[data-cb-car-preview-host]"
    ) !== null;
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
    const blade3d = mountBlade3d();
    mountContact();
    mountHeaderSearchToggle();
    mountRainSlider();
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
        mountHeaderSearch(index);
        mountMakes(index);
        mountFinder(index);
        mountProductPage(index, {
          openCart: drawer.open,
          refreshCart: drawer.refresh,
          blade3d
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
