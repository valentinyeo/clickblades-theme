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
  function matches(value, needle) {
    if (needle === null || needle === void 0 || needle.trim() === "") {
      return true;
    }
    return normalise(value) === normalise(needle);
  }
  function adaptorKeyFor(position, code) {
    return `${position}:${code.trim()}`;
  }
  function fitmentKey(vehicle) {
    return [
      vehicle.make,
      vehicle.model,
      vehicle.series,
      vehicle.body,
      String(vehicle.yearFrom),
      String(vehicle.yearTo)
    ].join("|");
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
  function listModels(index, make) {
    return [
      ...new Set(
        index.vehicles.filter((vehicle) => matches(vehicle.make, make)).map((vehicle) => vehicle.model)
      )
    ].sort((a, b) => a.localeCompare(b));
  }
  function listYears(index, make, model) {
    const years = /* @__PURE__ */ new Set();
    for (const vehicle of index.vehicles) {
      if (!matches(vehicle.make, make) || !matches(vehicle.model, model)) {
        continue;
      }
      for (let year = vehicle.yearFrom; year <= vehicle.yearTo; year += 1) {
        years.add(year);
      }
    }
    return [...years].sort((a, b) => b - a);
  }
  function isFitmentIndex(value) {
    if (typeof value !== "object" || value === null) {
      return false;
    }
    const vehicles = Reflect.get(value, "vehicles");
    const skuCatalog = Reflect.get(value, "skuCatalog");
    const adaptors = Reflect.get(value, "adaptors");
    return Reflect.get(value, "version") === 1 && typeof Reflect.get(value, "store") === "string" && Reflect.get(value, "currency") === "AUD" && typeof Reflect.get(value, "sourceRows") === "number" && Array.isArray(vehicles) && vehicles.length > 0 && typeof skuCatalog === "object" && skuCatalog !== null && typeof adaptors === "object" && adaptors !== null;
  }
  function isPositiveInt(value) {
    return Number.isInteger(value) && value > 0;
  }
  function indexProblems(index) {
    const problems = [];
    if (index.version !== 1) {
      problems.push(`unsupported index version ${String(index.version)}`);
    }
    if (index.store === "") {
      problems.push("index has no store handle");
    }
    if (index.currency !== "AUD") {
      problems.push(`currency must be AUD, found ${String(index.currency)}`);
    }
    if (index.vehicles.length === 0) {
      problems.push("index has no vehicles");
    }
    const ids = /* @__PURE__ */ new Set();
    const keys = /* @__PURE__ */ new Set();
    for (const vehicle of index.vehicles) {
      const where = vehicle.id === "" ? vehicle.label : vehicle.id;
      if (vehicle.id === "") {
        problems.push(`vehicle ${vehicle.label} has an empty id`);
      }
      if (ids.has(vehicle.id)) {
        problems.push(`duplicate vehicle id ${vehicle.id}`);
      }
      ids.add(vehicle.id);
      const key = fitmentKey(vehicle);
      if (keys.has(key)) {
        problems.push(`duplicate fitment key ${key}`);
      }
      keys.add(key);
      if (!isPositiveInt(vehicle.yearFrom) || !isPositiveInt(vehicle.yearTo)) {
        problems.push(`vehicle ${where} has a non positive year`);
      } else if (vehicle.yearFrom > vehicle.yearTo) {
        problems.push(`vehicle ${where} starts after it ends`);
      }
      if (vehicle.model === "" || vehicle.make === "") {
        problems.push(`vehicle ${where} is missing a make or model`);
      }
      if (vehicle.label === "") {
        problems.push(`vehicle ${where} has no display label`);
      }
      const { front } = vehicle;
      if (front.driver.sku === "") {
        problems.push(`vehicle ${where} has no driver blade`);
      }
      if (front.driver.in <= 0 || front.driver.mm <= 0) {
        problems.push(`vehicle ${where} has a driver blade with no size`);
      }
      if (!Object.hasOwn(index.skuCatalog, front.driver.sku)) {
        problems.push(`vehicle ${where} references unknown driver SKU ${front.driver.sku}`);
      }
      const frontAdaptorKey = adaptorKeyFor("front", front.adaptorCode);
      if (!Object.hasOwn(index.adaptors, frontAdaptorKey)) {
        problems.push(`vehicle ${where} references unknown front adaptor ${front.adaptorCode}`);
      } else if (index.adaptors[frontAdaptorKey]?.position !== "front") {
        problems.push(`vehicle ${where} uses a non front adaptor at the front`);
      }
      if (front.kind === "pair") {
        if (front.passenger.sku === "") {
          problems.push(`vehicle ${where} is a pair but has no passenger blade`);
        }
        if (front.passenger.in <= 0 || front.passenger.mm <= 0) {
          problems.push(`vehicle ${where} has a passenger blade with no size`);
        }
        if (!Object.hasOwn(index.skuCatalog, front.passenger.sku)) {
          problems.push(`vehicle ${where} references unknown passenger SKU ${front.passenger.sku}`);
        }
      }
      if (vehicle.rear !== null) {
        if (vehicle.rear.bladeSku === "") {
          problems.push(`vehicle ${where} has a rear fitment with no blade SKU`);
        } else if (!Object.hasOwn(index.skuCatalog, vehicle.rear.bladeSku)) {
          problems.push(`vehicle ${where} references unknown rear SKU ${vehicle.rear.bladeSku}`);
        }
        const rearAdaptorKey = adaptorKeyFor("rear", vehicle.rear.adaptorCode);
        if (!Object.hasOwn(index.adaptors, rearAdaptorKey)) {
          problems.push(`vehicle ${where} references unknown rear adaptor ${vehicle.rear.adaptorCode}`);
        } else if (index.adaptors[rearAdaptorKey]?.position !== "rear") {
          problems.push(`vehicle ${where} uses a non rear adaptor at the rear`);
        }
        if (vehicle.rear.rearIn <= 0 || vehicle.rear.rearMm <= 0) {
          problems.push(`vehicle ${where} has a rear blade with no size`);
        }
      }
    }
    return problems;
  }
  function assertIndexIntegrity(index) {
    const problems = indexProblems(index);
    if (problems.length > 0) {
      throw new FitmentIndexError("invalid-index", problems);
    }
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
  function isShopifyVariantId(value) {
    return typeof value === "number" && Number.isInteger(value) && value > 0;
  }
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
  function readAdaptor(index, code, position) {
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
    const adaptor = readAdaptor(index, adaptorCode, position);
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
      if (readAdaptor(index, front.adaptorCode, position).needsStaffCheck) {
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
        if (readAdaptor(index, vehicle.rear.adaptorCode, "Rear").needsStaffCheck) {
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

  // src/index.ts
  var FITMENT_INDEX_URL = "/assets/cb-fitment-index.json";
  var CART_ADD_URL = "/cart/add.js";
  var cachedIndex = null;
  async function loadIndex(url = FITMENT_INDEX_URL) {
    if (cachedIndex !== null) {
      return cachedIndex;
    }
    const response = await fetch(url, { headers: { Accept: "application/json" } });
    if (!response.ok) {
      throw new Error(`fitment index request failed with ${String(response.status)}`);
    }
    const parsed = await response.json();
    if (!isFitmentIndex(parsed)) {
      throw new Error("fitment index has an unexpected shape");
    }
    assertIndexIntegrity(parsed);
    cachedIndex = parsed;
    return parsed;
  }
  async function addToCart(index, vehicle, includeRear) {
    const result = buildCartAdd(index, vehicle, { includeRear });
    const response = await fetch(CART_ADD_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(result.payload)
    });
    if (!response.ok) {
      throw new CartError(
        "cart-rejected",
        `cart add rejected with ${String(response.status)}; the variants may not be imported yet`
      );
    }
    refreshCartCount();
    return result;
  }
  function isCartCount(value) {
    return typeof value === "object" && value !== null && typeof Reflect.get(value, "item_count") === "number";
  }
  function refreshCartCount() {
    const target = document.querySelector("[data-cb-cart-count]");
    if (target === null) {
      return;
    }
    fetch("/cart.js", { headers: { Accept: "application/json" } }).then((response) => response.ok ? response.json() : null).then((cart) => {
      if (isCartCount(cart)) {
        target.textContent = String(cart.item_count);
      }
    }).catch(() => void 0);
  }
  function readPicker(form) {
    const make = form.querySelector("[data-cb-make]");
    const model = form.querySelector("[data-cb-model]");
    const year = form.querySelector("[data-cb-year]");
    const status = form.querySelector("[data-cb-status]");
    if (make === null || model === null || year === null || status === null) {
      return null;
    }
    return { make, model, year, status };
  }
  function fillSelect(select, values, placeholder) {
    select.replaceChildren();
    const blank = document.createElement("option");
    blank.value = "";
    blank.textContent = placeholder;
    select.append(blank);
    for (const value of values) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      select.append(option);
    }
  }
  function mountVehiclePicker(index) {
    for (const form of document.querySelectorAll("[data-cb-fitment]")) {
      if (form.dataset["cbMounted"] === "true") {
        continue;
      }
      form.dataset["cbMounted"] = "true";
      const picker = readPicker(form);
      if (picker === null) {
        continue;
      }
      const makePlaceholder = picker.make.dataset["cbPlaceholder"] ?? "";
      const modelPlaceholder = picker.model.dataset["cbPlaceholder"] ?? "";
      const yearPlaceholder = picker.year.dataset["cbPlaceholder"] ?? "";
      fillSelect(picker.make, listMakes(index), makePlaceholder);
      picker.make.addEventListener("change", () => {
        fillSelect(picker.model, listModels(index, picker.make.value), modelPlaceholder);
        fillSelect(picker.year, [], yearPlaceholder);
        picker.status.textContent = "";
      });
      picker.model.addEventListener("change", () => {
        const years = listYears(index, picker.make.value, picker.model.value).map(String);
        fillSelect(picker.year, years, yearPlaceholder);
        picker.status.textContent = "";
      });
      picker.year.addEventListener("change", () => {
        const year = Number.parseInt(picker.year.value, 10);
        const found = findVehicles(index, {
          make: picker.make.value,
          model: picker.model.value,
          year: Number.isNaN(year) ? null : year
        });
        const first = found[0];
        picker.status.textContent = first === void 0 ? "" : first.label;
      });
    }
  }
  function boot() {
    const api = {
      findVehicles,
      listMakes,
      listModels,
      listYears,
      buildCartAdd,
      loadIndex: () => loadIndex(),
      addToCart: (vehicle, includeRear) => loadIndex().then((index) => addToCart(index, vehicle, includeRear))
    };
    if (typeof window !== "undefined") {
      window.ClickBlades = api;
    }
    if (typeof document === "undefined") {
      return;
    }
    const start = () => {
      if (!document.querySelector("[data-cb-fitment]")) {
        return;
      }
      loadIndex().then((index) => {
        mountVehiclePicker(index);
      }).catch(() => void 0);
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", start, { once: true });
    } else {
      start();
    }
  }
  boot();
})();
