/* Immo-Zen — comparateur de structures, généré depuis src/domain/structures.ts par scripts/guides.mjs. Ne pas modifier. */
"use strict";
var ImmoZenStructures = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/domain/structures.ts
  var structures_exports = {};
  __export(structures_exports, {
    FOREIGN_DEFICIT_CAP: () => FOREIGN_DEFICIT_CAP,
    FURNISHED_PREMIUM: () => FURNISHED_PREMIUM,
    IS_HIGH: () => IS_HIGH,
    IS_LOW: () => IS_LOW,
    IS_LOW_CEILING: () => IS_LOW_CEILING,
    JEANBRUN_CAP: () => JEANBRUN_CAP,
    JEANBRUN_COMMITMENT: () => JEANBRUN_COMMITMENT,
    JEANBRUN_RATE: () => JEANBRUN_RATE,
    LMNP_HOUSEHOLD_CAP: () => LMNP_HOUSEHOLD_CAP,
    LMNP_RATE_CAP: () => LMNP_RATE_CAP,
    MICRO_BIC_CEILING: () => MICRO_BIC_CEILING,
    PFU: () => PFU,
    PS_FONCIER: () => PS_FONCIER,
    PS_MEUBLE: () => PS_MEUBLE,
    STRUCTURE_DEFAULTS: () => STRUCTURE_DEFAULTS,
    STRUCTURE_HYPOTHESES: () => STRUCTURE_HYPOTHESES,
    STRUCTURE_KEYS: () => STRUCTURE_KEYS,
    STRUCTURE_LABELS: () => STRUCTURE_LABELS,
    capitalGainsSurtax: () => capitalGainsSurtax,
    compareStructure: () => compareStructure,
    compareStructures: () => compareStructures,
    corporateTaxAmount: () => corporateTaxAmount,
    holdingAllowances: () => holdingAllowances,
    loanYears: () => loanYears,
    privateCapitalGainsTax: () => privateCapitalGainsTax,
    structureInputsFromSimulation: () => structureInputsFromSimulation,
    structureInputsFromSiteParams: () => structureInputsFromSiteParams,
    structureVerdict: () => structureVerdict
  });
  var STRUCTURE_DEFAULTS = {
    price: 2e5,
    acquisitionFees: 15e3,
    works: 1e4,
    furniture: 6e3,
    landShare: 20,
    downPayment: 2e4,
    rate: 3.6,
    loanYears: 20,
    insuranceRate: 0.3,
    furnishedRent: 12e3,
    unfurnishedRent: 10500,
    charges: 2800,
    rentGrowth: 1.5,
    priceGrowth: 1.5,
    horizon: 20,
    tmi: 30,
    otherLmnpDepreciation: 0,
    jeanbrunDiscount: 15,
    lmnpFees: 400,
    companyFees: 1500,
    companySetup: 1200,
    exit: "revente"
  };
  var STRUCTURE_LABELS = {
    nu_reel: { label: "Location nue en nom propre (r\xE9el foncier) ou SCI \xE0 l\u2019IR", short: "Nu au r\xE9el", rent: "nu" },
    micro_bic: { label: "Location meubl\xE9e au micro-BIC", short: "Micro-BIC", rent: "meuble" },
    lmnp_reel: { label: "LMNP au r\xE9el (plafond 2027)", short: "LMNP r\xE9el", rent: "meuble" },
    jeanbrun: { label: "Dispositif Jeanbrun (location nue, loyer plafonn\xE9)", short: "Jeanbrun", rent: "nu" },
    sci_is: { label: "SCI \xE0 l\u2019IS, argent sorti en dividendes", short: "SCI \xE0 l\u2019IS", rent: "meuble" },
    sci_is_holding: { label: "SCI \xE0 l\u2019IS sous une holding, argent r\xE9investi", short: "SCI IS + holding", rent: "meuble" }
  };
  var STRUCTURE_KEYS = Object.keys(STRUCTURE_LABELS);
  var PS_FONCIER = 0.172;
  var PS_MEUBLE = 0.186;
  var PFU = 0.314;
  var LMNP_RATE_CAP = 0.025;
  var LMNP_HOUSEHOLD_CAP = 1e4;
  var MICRO_BIC_CEILING = 77700;
  var FOREIGN_DEFICIT_CAP = 10700;
  var JEANBRUN_RATE = 0.035;
  var JEANBRUN_CAP = 1e4;
  var JEANBRUN_COMMITMENT = 9;
  var IS_LOW = 0.15;
  var IS_HIGH = 0.25;
  var IS_LOW_CEILING = 42500;
  var r2 = (x) => Math.round(x * 100) / 100;
  function corporateTaxAmount(profit) {
    if (profit <= 0) return 0;
    return r2(Math.min(profit, IS_LOW_CEILING) * IS_LOW + Math.max(0, profit - IS_LOW_CEILING) * IS_HIGH);
  }
  function loanYears(amount, ratePct, years, insuranceRatePct, horizon) {
    const out = [];
    const n = Math.max(1, Math.round(years * 12));
    const m = ratePct / 100 / 12;
    const payment = amount <= 0 ? 0 : m === 0 ? amount / n : amount * m / (1 - (1 + m) ** -n);
    let remaining = Math.max(0, amount);
    const insurance = Math.max(0, amount) * insuranceRatePct / 100;
    for (let y = 1; y <= horizon; y++) {
      let interest = 0, principal = 0;
      for (let k = 0; k < 12 && remaining > 5e-3; k++) {
        const i = remaining * m;
        const p = Math.min(remaining, payment - i);
        interest += i;
        principal += p;
        remaining -= p;
      }
      out.push({ interest: r2(interest), insurance: y <= years ? r2(insurance) : 0, principal: r2(principal), remaining: r2(Math.max(0, remaining)) });
    }
    return out;
  }
  function holdingAllowances(years) {
    const y = Math.floor(years);
    let ir = 0, ps = 0;
    for (let k = 6; k <= y; k++) {
      ir += k <= 21 ? 6 : k === 22 ? 4 : 0;
      ps += k <= 21 ? 1.65 : k === 22 ? 1.6 : k <= 30 ? 9 : 0;
    }
    return { ir: Math.min(100, ir), ps: Math.min(100, ps) };
  }
  function capitalGainsSurtax(taxable) {
    if (taxable <= 5e4) return 0;
    const rate = taxable <= 1e5 ? 0.02 : taxable <= 15e4 ? 0.03 : taxable <= 2e5 ? 0.04 : taxable <= 25e4 ? 0.05 : 0.06;
    return r2(taxable * rate);
  }
  function privateCapitalGainsTax(sale, price, fees, years, reintegrated = 0) {
    const feesAllowed = Math.max(fees, price * 0.075);
    const worksAllowed = years >= 5 ? price * 0.15 : 0;
    const gain = Math.max(0, sale - price - feesAllowed - worksAllowed + reintegrated);
    const a = holdingAllowances(years);
    const ir = gain * (1 - a.ir / 100);
    const ps = gain * (1 - a.ps / 100);
    return { gain: r2(gain), tax: r2(ir * 0.19 + ps * PS_FONCIER + capitalGainsSurtax(ir)) };
  }
  var exitGainTax = (i, f) => i.exit === "conservation" ? 0 : f().tax;
  var grow = (v, pct, y) => v * (1 + pct / 100) ** (y - 1);
  function base(i, furnished) {
    var _a, _b;
    const cost = i.price + i.acquisitionFees + i.works + (furnished ? i.furniture : 0);
    const loan = Math.max(0, cost - i.downPayment);
    const schedule = loanYears(loan, i.rate, i.loanYears, i.insuranceRate, Math.max(1, Math.round(i.horizon)));
    const sale = r2(i.price * (1 + i.priceGrowth / 100) ** i.horizon);
    return { cost, loan, schedule, sale, remainingAtSale: (_b = (_a = schedule[schedule.length - 1]) == null ? void 0 : _a.remaining) != null ? _b : 0 };
  }
  function foncier(i, jeanbrun) {
    const H = Math.max(1, Math.round(i.horizon));
    const b = base(i, false);
    const rent0 = jeanbrun ? i.unfurnishedRent * (1 - i.jeanbrunDiscount / 100) : i.unfurnishedRent;
    const amort = jeanbrun ? Math.min(JEANBRUN_CAP, i.price * 0.8 * JEANBRUN_RATE) : 0;
    const rate = i.tmi / 100 + PS_FONCIER;
    let carry = 0, taxDuring = 0, cashDuring = 0, deducted = 0;
    const years = [];
    for (let y = 1; y <= H; y++) {
      const l = b.schedule[y - 1];
      const rent = grow(rent0, i.rentGrowth, y);
      const charges = grow(i.charges, i.rentGrowth, y) + (y === 1 ? i.works : 0);
      const financial = l.interest + l.insurance;
      const result = rent - financial - charges - amort;
      let tax = 0, taxable = 0;
      if (result >= 0) {
        const used = Math.min(carry, result);
        carry -= used;
        taxable = result - used;
        tax = taxable * rate;
      } else {
        const deficit = -result;
        const fromOther = rent >= financial ? deficit : Math.max(0, charges + amort);
        const global = Math.min(FOREIGN_DEFICIT_CAP, fromOther, deficit);
        carry += deficit - global;
        taxable = -global;
        tax = -global * (i.tmi / 100);
      }
      deducted += amort;
      const investorCash = rent - grow(i.charges, i.rentGrowth, y) - financial - l.principal - tax;
      taxDuring += tax;
      cashDuring += investorCash;
      years.push({ year: y, rent: r2(rent), deductible: r2(financial + charges), depreciation: r2(amort), taxable: r2(taxable), tax: r2(tax), investorCash: r2(investorCash) });
    }
    const pvTax = exitGainTax(i, () => privateCapitalGainsTax(b.sale, i.price, i.acquisitionFees, H, jeanbrun ? deducted : 0));
    const netAtExit = b.sale - b.remainingAtSale - pvTax;
    const warnings = [];
    if (jeanbrun && H < JEANBRUN_COMMITMENT) warnings.push(`L\u2019engagement de location Jeanbrun est de ${JEANBRUN_COMMITMENT} ans : une revente avant entra\xEEne la reprise de l\u2019avantage.`);
    if (jeanbrun) warnings.push("R\xE9serv\xE9 aux logements neufs ou anciens avec au moins 30 % de travaux, en immeuble collectif, lou\xE9s nu \xE0 un loyer plafonn\xE9.");
    return finish(i, b.loan, years, taxDuring, cashDuring, b.sale, pvTax, netAtExit, true, warnings);
  }
  function finish(i, loan, years, taxDuring, cashDuring, sale, taxAtExit, netAtExit, eligible, warnings) {
    const H = years.length;
    const wealth = cashDuring + netAtExit - i.downPayment;
    return {
      eligible,
      warnings,
      loan: r2(loan),
      years,
      taxDuring: r2(taxDuring),
      cashDuring: r2(cashDuring),
      monthlyCash: r2(cashDuring / (H * 12)),
      salePrice: r2(sale),
      taxAtExit: r2(taxAtExit),
      netAtExit: r2(netAtExit),
      wealth: r2(wealth),
      taxTotal: r2(taxDuring + taxAtExit)
    };
  }
  function microBic(i) {
    const H = Math.max(1, Math.round(i.horizon));
    const b = base(i, true);
    const rate = i.tmi / 100 + PS_MEUBLE;
    let taxDuring = 0, cashDuring = 0, eligible = true;
    const years = [];
    for (let y = 1; y <= H; y++) {
      const l = b.schedule[y - 1];
      const rent = grow(i.furnishedRent, i.rentGrowth, y);
      if (rent > MICRO_BIC_CEILING) eligible = false;
      const taxable = rent * 0.5;
      const tax = taxable * rate;
      const investorCash = rent - grow(i.charges, i.rentGrowth, y) - l.interest - l.insurance - l.principal - tax;
      taxDuring += tax;
      cashDuring += investorCash;
      years.push({ year: y, rent: r2(rent), deductible: 0, depreciation: 0, taxable: r2(taxable), tax: r2(tax), investorCash: r2(investorCash) });
    }
    const pvTax = exitGainTax(i, () => privateCapitalGainsTax(b.sale, i.price, i.acquisitionFees, H));
    const warnings = eligible ? [] : [`Loyers au-dessus de ${MICRO_BIC_CEILING.toLocaleString("fr-FR")} \u20AC : le micro-BIC n\u2019est pas accessible.`];
    return finish(i, b.loan, years, taxDuring, cashDuring, b.sale, pvTax, b.sale - b.remainingAtSale - pvTax, eligible, warnings);
  }
  function lmnpReel(i) {
    const H = Math.max(1, Math.round(i.horizon));
    const b = base(i, true);
    const rate = i.tmi / 100 + PS_MEUBLE;
    const building = i.price * (1 - i.landShare / 100);
    const buildingCap = Math.max(0, Math.min(building * LMNP_RATE_CAP, LMNP_HOUSEHOLD_CAP - Math.max(0, i.otherLmnpDepreciation)));
    const buildingAmort = Math.min(building / 30, buildingCap);
    let deficit = 0, reported = 0, taxDuring = 0, cashDuring = 0, reintegrated = 0;
    const years = [];
    for (let y = 1; y <= H; y++) {
      const l = b.schedule[y - 1];
      const rent = grow(i.furnishedRent, i.rentGrowth, y);
      const charges = grow(i.charges, i.rentGrowth, y);
      const deductible = charges + l.interest + l.insurance + i.lmnpFees + (y === 1 ? i.acquisitionFees : 0);
      let result = rent - deductible;
      if (result < 0) {
        deficit += -result;
        result = 0;
      } else {
        const u = Math.min(deficit, result);
        deficit -= u;
        result -= u;
      }
      const usedBuilding = Math.min(buildingAmort, result);
      result -= usedBuilding;
      reported += (y <= 7 ? i.furniture / 7 : 0) + (y <= 10 ? i.works / 10 : 0);
      const usedOther = Math.min(reported, result);
      reported -= usedOther;
      result -= usedOther;
      reintegrated += usedBuilding + Math.min(usedOther, y <= 10 ? i.works / 10 : 0);
      const tax = result * rate;
      const investorCash = rent - charges - l.interest - l.insurance - l.principal - i.lmnpFees - tax;
      taxDuring += tax;
      cashDuring += investorCash;
      years.push({ year: y, rent: r2(rent), deductible: r2(deductible), depreciation: r2(usedBuilding + usedOther), taxable: r2(result), tax: r2(tax), investorCash: r2(investorCash) });
    }
    const pvTax = exitGainTax(i, () => privateCapitalGainsTax(b.sale, i.price, i.acquisitionFees, H, reintegrated));
    const warnings = [];
    if (buildingCap < building / 30 - 0.5) warnings.push(`Amortissement du b\xE2ti limit\xE9 \xE0 ${Math.round(buildingCap).toLocaleString("fr-FR")} \u20AC par an par le plafond 2027 (au lieu de ${Math.round(building / 30).toLocaleString("fr-FR")} \u20AC).`);
    return finish(i, b.loan, years, taxDuring, cashDuring, b.sale, pvTax, b.sale - b.remainingAtSale - pvTax, true, warnings);
  }
  function sciIs(i, holding) {
    const H = Math.max(1, Math.round(i.horizon));
    const b = base(i, true);
    const land = i.price * (i.landShare / 100);
    const building = i.price - land;
    let carry = 0, treasury = 0, contributions = i.downPayment, injected = 0, taxDuring = 0, accumulated = 0;
    const years = [];
    for (let y = 1; y <= H; y++) {
      const l = b.schedule[y - 1];
      const rent = grow(i.furnishedRent, i.rentGrowth, y);
      const charges = grow(i.charges, i.rentGrowth, y);
      const fees = i.companyFees + (y === 1 ? i.companySetup + i.acquisitionFees : 0);
      const depreciation = building / 30 + (y <= 10 ? i.works / 10 : 0) + (y <= 7 ? i.furniture / 7 : 0);
      accumulated += depreciation;
      let result = rent - charges - l.interest - l.insurance - fees - depreciation;
      let taxable = 0;
      if (result < 0) carry += -result;
      else {
        const u = Math.min(carry, result);
        carry -= u;
        taxable = result - u;
      }
      const tax = corporateTaxAmount(taxable);
      treasury += rent - charges - l.interest - l.insurance - l.principal - i.companyFees - (y === 1 ? i.companySetup : 0) - tax;
      let investorCash = 0;
      if (treasury < 0) {
        investorCash = treasury;
        injected += -treasury;
        contributions += -treasury;
        treasury = 0;
      }
      taxDuring += tax;
      years.push({ year: y, rent: r2(rent), deductible: r2(charges + l.interest + l.insurance + fees), depreciation: r2(depreciation), taxable: r2(result), tax: r2(tax), investorCash: r2(investorCash) });
    }
    const bookValue = Math.max(0, i.price + i.works + i.furniture - accumulated);
    const gain = b.sale - bookValue;
    const taxableGain = Math.max(0, gain - carry);
    const keep = i.exit === "conservation";
    const isOnSale = keep ? 0 : corporateTaxAmount(taxableGain);
    const assets = b.sale - b.remainingAtSale - isOnSale + treasury;
    const repayable = Math.min(Math.max(0, assets), contributions);
    const surplus = Math.max(0, assets - repayable);
    const distributionTax = keep ? 0 : surplus * (holding ? 0.05 * IS_HIGH : PFU);
    const netAtExit = assets - distributionTax;
    const warnings = holding ? ["La holding garde l\u2019argent pour r\xE9investir : le PFU de 31,4 % reste d\xFB le jour o\xF9 il est vers\xE9 \xE0 l\u2019associ\xE9."] : [];
    return finish(i, b.loan, years, taxDuring, -injected, b.sale, isOnSale + distributionTax, netAtExit, true, warnings);
  }
  function compareStructure(key, i) {
    const r = key === "nu_reel" ? foncier(i, false) : key === "jeanbrun" ? foncier(i, true) : key === "micro_bic" ? microBic(i) : key === "lmnp_reel" ? lmnpReel(i) : sciIs(i, key === "sci_is_holding");
    return { key, label: STRUCTURE_LABELS[key].label, ...r };
  }
  function compareStructures(i, keys = STRUCTURE_KEYS) {
    return keys.map((k) => compareStructure(k, i)).sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.wealth - a.wealth);
  }
  function structureVerdict(results) {
    const best = results.find((r) => r.eligible);
    const lmnp = results.find((r) => r.key === "lmnp_reel");
    if (!best || !lmnp) return "";
    const fmt = (n) => `${Math.round(Math.abs(n)).toLocaleString("fr-FR")} \u20AC`;
    if (best.key === "lmnp_reel") return "Le LMNP au r\xE9el reste la structure la plus avantageuse pour ce projet : la soci\xE9t\xE9 n\u2019apporte rien ici.";
    const gap = best.wealth - lmnp.wealth;
    if (gap < 5e3) return `${STRUCTURE_LABELS[best.key].short} arrive en t\xEAte, mais \xE0 ${fmt(gap)} pr\xE8s du LMNP au r\xE9el : la simplicit\xE9 du LMNP compte aussi.`;
    return `${STRUCTURE_LABELS[best.key].short} arrive en t\xEAte, avec ${fmt(gap)} d\u2019enrichissement net de plus que le LMNP au r\xE9el sur ${results[0].years.length} ans.`;
  }
  var STRUCTURE_HYPOTHESES = [
    "Revente \xE0 la fin de la dur\xE9e de d\xE9tention, cr\xE9dit rembours\xE9 avec le prix de vente ; mobilier sans valeur de revente. En conservation : valeur estim\xE9e moins le cr\xE9dit restant, sans imp\xF4t sur la plus-value latente.",
    "Pr\xE9l\xE8vements sociaux de 17,2 % sur les revenus fonciers et les plus-values, 18,6 % sur les revenus de location meubl\xE9e ; dividendes au PFU de 31,4 %.",
    "LMNP au r\xE9el : b\xE2ti amorti sur 30 ans, limit\xE9 \xE0 2,5 % de sa valeur et \xE0 10 000 \u20AC par foyer (budget 2027) ; mobilier et travaux compt\xE9s hors plafond, ce que l\u2019administration doit encore confirmer pour les travaux ; amortissements r\xE9int\xE9gr\xE9s dans la plus-value.",
    "Jeanbrun : 3,5 % de 80 % du prix par an, plafonn\xE9 \xE0 10 000 \u20AC, d\xE9ficit imputable sur le revenu global jusqu\u2019\xE0 10 700 \u20AC ; amortissements r\xE9int\xE9gr\xE9s \xE0 la revente par prudence.",
    "SCI \xE0 l\u2019IS : IS \xE0 15 % puis 25 %, plus-value calcul\xE9e sur la valeur nette comptable ; tr\xE9sorerie gard\xE9e dans la soci\xE9t\xE9, apports de l\u2019associ\xE9 rembours\xE9s sans imp\xF4t.",
    "Location nue au r\xE9el : la SCI \xE0 l\u2019IR donne le m\xEAme r\xE9sultat fiscal qu\u2019une d\xE9tention en nom propre."
  ];
  var FURNISHED_PREMIUM = 0.12;
  function structureInputsFromSimulation(s, r, defaults = STRUCTURE_DEFAULTS) {
    const rent = Math.max(0, r.annualRent - r.annualVacancy);
    const furnished = s.furniture > 0;
    return {
      ...defaults,
      price: r2(r.netPrice + r.agencyFees),
      acquisitionFees: r2(r.notaryFees + s.guaranteeFees + s.dossierFees),
      works: s.works,
      furniture: furnished ? s.furniture : defaults.furniture,
      downPayment: r2(r.equity),
      rate: s.interestRate,
      loanYears: s.loanYears || defaults.loanYears,
      insuranceRate: s.insuranceRate,
      furnishedRent: r2(furnished ? rent : rent * (1 + FURNISHED_PREMIUM)),
      unfurnishedRent: r2(furnished ? rent / (1 + FURNISHED_PREMIUM) : rent),
      charges: r2(r.annualOwnerCharges)
    };
  }
  var SITE_PARAMS = [
    ["prix", "price"],
    ["frais", "acquisitionFees"],
    ["travaux", "works"],
    ["mobilier", "furniture"],
    ["terrain", "landShare"],
    ["apport", "downPayment"],
    ["taux", "rate"],
    ["duree", "loanYears"],
    ["assurance", "insuranceRate"],
    ["loyer_meuble", "furnishedRent"],
    ["loyer_nu", "unfurnishedRent"],
    ["charges", "charges"],
    ["revalo", "rentGrowth"],
    ["valo", "priceGrowth"],
    ["horizon", "horizon"],
    ["tmi", "tmi"],
    ["autres_amort", "otherLmnpDepreciation"],
    ["decote", "jeanbrunDiscount"],
    ["frais_lmnp", "lmnpFees"],
    ["frais_societe", "companyFees"],
    ["creation", "companySetup"]
  ];
  function structureInputsFromSiteParams(q) {
    if (!q.has("prix")) return null;
    const out = { ...STRUCTURE_DEFAULTS };
    for (const [key, field] of SITE_PARAMS) {
      const raw = q.get(key);
      if (raw === null || raw.trim() === "") continue;
      const n = Number(raw.replace(/\s/g, "").replace(",", "."));
      if (Number.isFinite(n) && n >= 0) out[field] = n;
    }
    out.exit = q.get("sortie") === "conservation" ? "conservation" : "revente";
    return out.price > 0 ? out : null;
  }
  return __toCommonJS(structures_exports);
})();
