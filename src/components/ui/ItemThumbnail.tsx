"use client";

import React from "react";

interface ItemThumbnailProps {
  name: string;
  category?: string | null;
  imageUrl?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}

interface VisualSpec {
  symbol: string;
  bg: string;
  border: string;
  tag?: string;
  tagBg?: string;
}

function extractSizeTag(name: string): string | undefined {
  const n = name.toLowerCase();
  if (n.includes("1.5l")) return "1.5L";
  if (/\b1l\b/.test(n)) return "1L";
  if (n.includes("500ml")) return "500";
  if (n.includes("350ml")) return "350";
  if (n.includes("water l")) return "L";
  if (n.includes("water s")) return "S";
  if (n.includes("glass large")) return "L";
  if (n.includes("glass small")) return "S";
  if (n.includes("cheese -1")) return "#1";
  if (n.includes("cheese -2")) return "#2";
  if (n.includes("non marinated")) return "RAW";
  if (n.includes("marinated")) return "MAR";
  return undefined;
}

function pickCatalogPhoto(name: string, category?: string | null): string | null {
  const n = name.toLowerCase();
  const c = (category || "").toLowerCase();

  // Only map finished dish categories/items to finished dish studio photos
  if (
    c.includes("cleaning") ||
    c.includes("packaging") ||
    c.includes("spice") ||
    c.includes("sauce") ||
    c.includes("produce") ||
    c.includes("dairy") ||
    c.includes("bakery") ||
    c.includes("dry goods") ||
    c.includes("meat") ||
    c.includes("drink") ||
    c.includes("dessert") ||
    c === "other"
  ) {
    return null;
  }

  if (n.includes("fish") && n.includes("burger")) return "/catalog/burger-fish.jpg";
  if ((n.includes("beef") || n.includes("smash") || n.includes("smack")) && n.includes("burger")) {
    return "/catalog/burger-beef.jpg";
  }
  if (n.includes("burger")) return "/catalog/burger-chicken.jpg";
  if (n.includes("pizza")) return "/catalog/pizza.jpg";
  if (n.includes("pasta") || n.includes("alfredo") || n.includes("penne")) return "/catalog/pasta.jpg";
  if (n.includes("fries")) return "/catalog/fries.jpg";
  if (n.includes("sandwich") || n.includes("club")) return "/catalog/sandwich.jpg";
  if (n.includes("wrap") || n.includes("bazooka")) return "/catalog/wrap.jpg";
  if (n.includes("wing") || n.includes("lolipop") || n.includes("fried chicken") || n.includes("dynamite chicken")) {
    return "/catalog/wings.jpg";
  }
  if (n.includes("prawn") || n.includes("tempura")) return "/catalog/prawns.jpg";
  if (n.includes("soup")) return "/catalog/soup.jpg";
  if (n.includes("chow") || n.includes("noodle") || n.includes("chop suey")) return "/catalog/chowmein.jpg";

  if (c.includes("pizza")) return "/catalog/pizza.jpg";
  if (c.includes("burger")) return "/catalog/burger-chicken.jpg";
  if (c.includes("pasta")) return "/catalog/pasta.jpg";
  if (c.includes("sandwich")) return "/catalog/sandwich.jpg";
  if (c.includes("wrap") || c.includes("fried chicken")) return "/catalog/wings.jpg";
  if (c.includes("soup")) return "/catalog/soup.jpg";
  if (c.includes("chow")) return "/catalog/chowmein.jpg";
  if (c.includes("side")) return "/catalog/fries.jpg";

  return null;
}

function pickVisual(name: string, category?: string | null): VisualSpec {
  const n = name.toLowerCase();
  const c = (category || "").toLowerCase();
  const tag = extractSizeTag(name);

  // --- CLEANING & HYGIENE (checked BEFORE food keywords like "lemon") ---
  if (n.includes("lemonmax") || n.includes("dishwash")) {
    return { symbol: "🫧", bg: "bg-lime-50", border: "border-lime-300/80" };
  }
  if (n.includes("air freshener")) {
    return { symbol: "💨", bg: "bg-violet-50", border: "border-violet-200" };
  }
  if (n.includes("glove")) {
    return { symbol: "🧤", bg: "bg-sky-50", border: "border-sky-200" };
  }
  if (n.includes("kingtox") || n.includes("spray")) {
    return { symbol: " Spray".trim() ? "🪳" : "🧴", bg: "bg-rose-50", border: "border-rose-300/80" };
  }
  if (n.includes("sponge")) {
    return { symbol: "🧽", bg: "bg-yellow-50", border: "border-yellow-300/80" };
  }
  if (n.includes("surf") || n.includes("detergent") || n.includes("soap")) {
    return { symbol: "🧴", bg: "bg-cyan-50", border: "border-cyan-200" };
  }

  // --- PACKAGING & DISPOSABLES ---
  if (n.includes("butter paper")) return { symbol: "📜", bg: "bg-amber-50", border: "border-amber-200" };
  if (n.includes("pizza box")) return { symbol: "📦", bg: "bg-orange-50", border: "border-orange-200" };
  if (n.includes("pizza table")) return { symbol: "🪑", bg: "bg-stone-50", border: "border-stone-200" };
  if (n.includes("printer roll")) return { symbol: "🧾", bg: "bg-slate-50", border: "border-slate-300" };
  if (n.includes("kitchen tissue roll")) return { symbol: "🧻", bg: "bg-stone-50", border: "border-stone-200" };
  if (n.includes("tissue")) return { symbol: "🗒️", bg: "bg-neutral-50", border: "border-neutral-200" };
  if (n.includes("shopper")) return { symbol: "🛍️", bg: "bg-indigo-50", border: "border-indigo-200" };
  if (n.includes("straw")) return { symbol: "🥢", bg: "bg-pink-50", border: "border-pink-200" };
  if (n.includes("oil pouch")) return { symbol: "🛍️", bg: "bg-yellow-50", border: "border-yellow-200" };
  if (n.includes("food pack")) return { symbol: "🥡", bg: "bg-amber-50", border: "border-amber-200" };
  if (n.includes("disposable glass")) return { symbol: "🥤", bg: "bg-slate-50", border: "border-slate-200" };
  if (n.includes("glass")) return { symbol: "🥛", bg: "bg-sky-50", border: "border-sky-200", tag, tagBg: "bg-sky-700" };

  // --- DRINKS & BEVERAGES (distinct per brand & size!) ---
  if (c.includes("drink") || c.includes("beverage")) {
    if (n === "ice" || n.includes("ice cube")) return { symbol: "🧊", bg: "bg-cyan-50", border: "border-cyan-200" };
    if (n.includes("mineral water")) return { symbol: "💧", bg: "bg-sky-50", border: "border-sky-300/80", tag, tagBg: "bg-sky-600" };
    if (/\bpepsi\b/.test(n)) return { symbol: "🔵", bg: "bg-blue-50", border: "border-blue-300/80", tag, tagBg: "bg-blue-700" };
    if (n.includes("cola next")) return { symbol: "🥤", bg: "bg-rose-50", border: "border-rose-300/80", tag, tagBg: "bg-rose-700" };
    if (/\b(marinda|mirinda)\b/.test(n)) return { symbol: "🍊", bg: "bg-orange-50", border: "border-orange-300/80", tag, tagBg: "bg-orange-600" };
    if (n.includes("7up mint")) return { symbol: "🌿", bg: "bg-emerald-50", border: "border-emerald-300/80", tag: "1.5L", tagBg: "bg-emerald-700" };
    if (/\b7up\b/.test(n)) return { symbol: "🍋", bg: "bg-emerald-50", border: "border-emerald-300/80", tag, tagBg: "bg-emerald-600" };
    if (/\bdew\b/.test(n)) return { symbol: "⚡", bg: "bg-lime-50", border: "border-lime-400/70", tag, tagBg: "bg-lime-700" };
    if (n.includes("fizz up")) return { symbol: "🫧", bg: "bg-teal-50", border: "border-teal-300/80", tag, tagBg: "bg-teal-600" };
    if (/\bsting\b/.test(n)) return { symbol: "🔥", bg: "bg-red-50", border: "border-red-300/80", tag, tagBg: "bg-red-700" };
    if (/\bslice\b/.test(n)) return { symbol: "🥭", bg: "bg-amber-50", border: "border-amber-300/80" };
    if (n.includes("apple juice")) return { symbol: "🧃", bg: "bg-red-50", border: "border-red-200" };
    if (/\btea\b/.test(n) || n.includes("chai")) return { symbol: "🍵", bg: "bg-amber-50", border: "border-amber-200" };
  }

  // --- BAKERY & BREAD (distinct for each of the 4 items + category fallback!) ---
  if (n.includes("bread crumb")) return { symbol: "🌾", bg: "bg-amber-50", border: "border-amber-300/70" };
  if (n.includes("plain bun")) return { symbol: "🍔", bg: "bg-orange-50", border: "border-orange-200" };
  if (n.includes("shawarma bread")) return { symbol: "🫓", bg: "bg-stone-50", border: "border-stone-300/80" };
  if (n.includes("tortilla bread")) return { symbol: "🌮", bg: "bg-yellow-50", border: "border-yellow-300/80" };
  if (n.includes("bread") || c.includes("bakery")) return { symbol: "🍞", bg: "bg-amber-50", border: "border-amber-300/70" };

  // --- DAIRY & CHEESE ---
  if (n.includes("butter")) return { symbol: "🧈", bg: "bg-yellow-50", border: "border-yellow-300/80" };
  if (n.includes("cheese")) return { symbol: "🧀", bg: "bg-amber-50", border: "border-amber-300/80", tag, tagBg: "bg-amber-700" };
  if (n.includes("milk cream")) return { symbol: "🍨", bg: "bg-stone-50", border: "border-stone-200" };
  if (n.includes("milk")) return { symbol: "🥛", bg: "bg-sky-50", border: "border-sky-200" };
  if (n.includes("yogurt")) return { symbol: "🥣", bg: "bg-slate-50", border: "border-slate-200" };

  // --- DESSERTS & SYRUPS ---
  if (n.includes("blueberry")) return { symbol: "🫐", bg: "bg-indigo-50", border: "border-indigo-200" };
  if (n.includes("strawberry")) return { symbol: "🍓", bg: "bg-rose-50", border: "border-rose-200" };
  if (n.includes("chocolate syrup")) return { symbol: "🍫", bg: "bg-amber-50", border: "border-amber-300/70" };
  if (n.includes("honey")) return { symbol: "🍯", bg: "bg-yellow-50", border: "border-yellow-300/80" };
  if (n.includes("oreo") || n.includes("biscuit")) return { symbol: "🍪", bg: "bg-stone-100", border: "border-stone-300" };

  // --- DRY GOODS & PASTA ---
  if (n.includes("alfredo pasta")) return { symbol: "🍝", bg: "bg-amber-50", border: "border-amber-200" };
  if (n.includes("penne pasta")) return { symbol: " Macaroni".trim() ? "🥢" : "🍝", bg: "bg-yellow-50", border: "border-yellow-200" };
  if (n.includes("fries")) return { symbol: "🍟", bg: "bg-amber-50", border: "border-amber-300/80" };
  if (n.includes("corn flour")) return { symbol: "🌽", bg: "bg-yellow-50", border: "border-yellow-200" };
  if (n.includes("maida")) return { symbol: "🌾", bg: "bg-stone-50", border: "border-stone-200" };
  if (n.includes("sugar")) return { symbol: "🍬", bg: "bg-pink-50", border: "border-pink-200" };

  // --- FINISHED DISH CATEGORIES (checked BEFORE raw ingredient keywords like "chicken") ---
  if (c.includes("gravy") || c.includes("gravies") || c.includes("thai") || c.includes("korean")) {
    if (n.includes("green") || n.includes("basil")) {
      return { symbol: "🥘", bg: "bg-emerald-50", border: "border-emerald-200" };
    }
    if (n.includes("red") || n.includes("szechuan") || n.includes("chilli") || n.includes("dragon")) {
      return { symbol: "🍲", bg: "bg-rose-50", border: "border-rose-200" };
    }
    if (n.includes("almond") || n.includes("cashew") || n.includes("peanut") || n.includes("kungpao")) {
      return { symbol: "🥜", bg: "bg-amber-50", border: "border-amber-200" };
    }
    return { symbol: "🍛", bg: "bg-orange-50", border: "border-orange-200" };
  }
  if (c === "rice" || (n.includes("rice") && !c.includes("dry"))) {
    if (n.includes("egg")) return { symbol: "🍳", bg: "bg-amber-50", border: "border-amber-200" };
    if (n.includes("vegetable")) return { symbol: "🥗", bg: "bg-emerald-50", border: "border-emerald-200" };
    if (n.includes("garlic")) return { symbol: "🧄", bg: "bg-stone-50", border: "border-stone-200" };
    return { symbol: "🍚", bg: "bg-stone-50", border: "border-stone-200" };
  }
  if (c.includes("dessert")) {
    if (n.includes("brownie") || n.includes("chocolate")) {
      return { symbol: "🍫", bg: "bg-amber-50", border: "border-amber-300/80" };
    }
    return { symbol: "🍰", bg: "bg-violet-50", border: "border-violet-200" };
  }
  if (c.includes("starter")) {
    if (n.includes("dumpling")) return { symbol: "🥟", bg: "bg-amber-50", border: "border-amber-200" };
    if (n.includes("cracker")) return { symbol: "🍘", bg: "bg-orange-50", border: "border-orange-200" };
    if (n.includes("fish")) return { symbol: "🐟", bg: "bg-sky-50", border: "border-sky-200" };
    return { symbol: "🍢", bg: "bg-amber-50", border: "border-amber-200" };
  }
  if (c === "drinks" && n.includes("margarita")) {
    return { symbol: "🍹", bg: "bg-emerald-50", border: "border-emerald-200" };
  }

  // --- MEAT & POULTRY (raw ingredients) ---
  if (n.includes("9 cut")) return { symbol: "🍗", bg: "bg-orange-50", border: "border-orange-300/80", tag, tagBg: n.includes("non") ? "bg-stone-600" : "bg-orange-700" };
  if (n.includes("boneless thigh")) return { symbol: "🍖", bg: "bg-rose-50", border: "border-rose-200" };
  if (n.includes("chicken fillet")) return { symbol: "🥩", bg: "bg-orange-50", border: "border-orange-200" };
  if (n.includes("chicken patty")) return { symbol: "🟠", bg: "bg-amber-50", border: "border-amber-300/80" };
  if (n.includes("chicken strips")) return { symbol: "🥓", bg: "bg-amber-50", border: "border-amber-200" };
  if (n.includes("drumstick")) return { symbol: "🍗", bg: "bg-amber-50", border: "border-amber-300/80" };
  if (n.includes("nugget")) return { symbol: "🥠", bg: "bg-yellow-50", border: "border-yellow-300/80" };
  if (n.includes("pepperoni")) return { symbol: "🍕", bg: "bg-red-50", border: "border-red-200" };
  if (n.includes("sausage")) return { symbol: "🌭", bg: "bg-rose-50", border: "border-rose-200" };
  if (n.includes("seekh")) return { symbol: "🍢", bg: "bg-amber-50", border: "border-amber-300/80" };
  if (n.includes("chicken")) return { symbol: "🐔", bg: "bg-orange-50", border: "border-orange-200" };

  // --- PRODUCE & VEGETABLES ---
  if (n.includes("bun gobi") || n.includes("cabbage")) return { symbol: "🥬", bg: "bg-emerald-50", border: "border-emerald-200" };
  if (n.includes("cucumber")) return { symbol: "🥒", bg: "bg-green-50", border: "border-green-200" };
  if (n.includes("jalapeno")) return { symbol: "🫑", bg: "bg-green-50", border: "border-green-300/80" };
  if (n.includes("loki")) return { symbol: "🍈", bg: "bg-lime-50", border: "border-lime-200" };
  if (n.includes("mushroom")) return { symbol: "🍄", bg: "bg-stone-50", border: "border-stone-300/80" };
  if (n.includes("olive")) return { symbol: "🫒", bg: "bg-olive-50 bg-lime-50", border: "border-lime-300/80" };
  if (n.includes("onion")) return { symbol: "🧅", bg: "bg-purple-50", border: "border-purple-200" };
  if (n.includes("phaliyan")) return { symbol: "🫛", bg: "bg-emerald-50", border: "border-emerald-300/80" };
  if (n.includes("potato")) return { symbol: "🥔", bg: "bg-amber-50", border: "border-amber-200" };
  if (n.includes("sweet corn")) return { symbol: "🌽", bg: "bg-yellow-50", border: "border-yellow-200" };
  if (n.includes("tomato")) return { symbol: "🍅", bg: "bg-red-50", border: "border-red-200" };

  // --- SAUCES & CONDIMENTS ---
  if (n.includes("adrak")) return { symbol: "🫚", bg: "bg-amber-50", border: "border-amber-200" };
  if (n.includes("lussan")) return { symbol: "🧄", bg: "bg-stone-50", border: "border-stone-200" };
  if (n.includes("bbq")) return { symbol: "🔥", bg: "bg-orange-50", border: "border-orange-300/80" };
  if (n.includes("chilli garlic")) return { symbol: "🌶️", bg: "bg-red-50", border: "border-red-300/80" };
  if (n.includes("chilli sauce")) return { symbol: "🫙", bg: "bg-red-50", border: "border-red-200" };
  if (n.includes("dip sauce")) return { symbol: "🥣", bg: "bg-orange-50", border: "border-orange-200" };
  if (n.includes("ketchup")) return { symbol: "🍅", bg: "bg-red-50", border: "border-red-200" };
  if (n.includes("lemon juice")) return { symbol: "🍋", bg: "bg-yellow-50", border: "border-yellow-300/80" };
  if (n.includes("mayo classic")) return { symbol: "🥫", bg: "bg-stone-50", border: "border-stone-200" };
  if (n.includes("mayo real")) return { symbol: "🥛", bg: "bg-amber-50", border: "border-amber-200" };
  if (n.includes("mustard")) return { symbol: "🟡", bg: "bg-yellow-50", border: "border-yellow-300/80" };
  if (n.includes("oil")) return { symbol: "🫗", bg: "bg-yellow-50", border: "border-yellow-200" };
  if (n.includes("soya")) return { symbol: "🥢", bg: "bg-stone-100", border: "border-stone-300" };
  if (n.includes("vinegar")) return { symbol: "🧪", bg: "bg-slate-50", border: "border-slate-200" };

  // --- SPICES & MASALAS ---
  if (n.includes("black pepper")) return { symbol: "⚫", bg: "bg-stone-100", border: "border-stone-300" };
  if (n.includes("white pepper")) return { symbol: "⚪", bg: "bg-stone-50", border: "border-stone-200" };
  if (n.includes("black salt")) return { symbol: "🧂", bg: "bg-purple-50", border: "border-purple-200" };
  if (n === "salt") return { symbol: "🧂", bg: "bg-slate-50", border: "border-slate-200" };
  if (n.includes("lemon powder")) return { symbol: "🍋", bg: "bg-yellow-50", border: "border-yellow-200" };
  if (n.includes("oregano") || n.includes("tarragon")) return { symbol: "🌿", bg: "bg-emerald-50", border: "border-emerald-200" };
  if (n.includes("paprika") || n.includes("crush chilli") || n.includes("dara mirch")) return { symbol: "🌶️", bg: "bg-red-50", border: "border-red-300/80" };
  if (n.includes("food colour")) return { symbol: "🎨", bg: "bg-pink-50", border: "border-pink-200" };
  if (n.includes("til")) return { symbol: "🌰", bg: "bg-amber-50", border: "border-amber-200" };
  if (n.includes("zeera")) return { symbol: "🌾", bg: "bg-stone-50", border: "border-stone-300" };
  if (n.includes("tikka") || n.includes("tandoori")) return { symbol: "🔥", bg: "bg-orange-50", border: "border-orange-300/80" };
  if (n.includes("masala") || n.includes("powder")) return { symbol: "🫙", bg: "bg-amber-50", border: "border-amber-200" };

  // --- OTHER ---
  if (n === "f1" || n === "f2") return { symbol: "🏷️", bg: "bg-slate-50", border: "border-slate-200", tag: n.toUpperCase(), tagBg: "bg-slate-700" };

  // --- FINISHED DISH FALLBACKS ---
  if (n.includes("gravy") || c.includes("gravy") || c.includes("gravies") || c.includes("thai") || c.includes("korean")) {
    return { symbol: "🍛", bg: "bg-rose-50", border: "border-rose-200" };
  }
  if (n.includes("rice")) return { symbol: "🍚", bg: "bg-stone-50", border: "border-stone-200" };
  if (n.includes("brownie")) return { symbol: "🍫", bg: "bg-amber-50", border: "border-amber-200" };
  if (n.includes("margarita")) return { symbol: "🍹", bg: "bg-emerald-50", border: "border-emerald-200" };

  return { symbol: "🍽️", bg: "bg-stone-50", border: "border-stone-200/80" };
}

const SIZE_CLASSES = {
  sm: "h-8 w-8 rounded-lg text-[16px]",
  md: "h-10 w-10 rounded-xl text-[20px]",
  lg: "h-12 w-12 rounded-xl text-[24px]",
};

export function resolveItemPhoto(
  name: string,
  category?: string | null,
  imageUrl?: string | null
): string | null {
  return imageUrl || pickCatalogPhoto(name, category);
}

interface BottleSpec {
  liquid: string;
  cap: string;
  labelBg: string;
  labelText: string;
  label: string;
  shape: "bottle" | "water" | "juice";
  tag?: string;
}

function pickBottleGraphic(name: string, category?: string | null): BottleSpec | null {
  const n = name.toLowerCase();
  const c = (category || "").toLowerCase();
  // Only match drink bottles inside drink/beverage categories (or when no category is set)
  if (c && !c.includes("drink") && !c.includes("beverage")) {
    return null;
  }
  const tag = extractSizeTag(name);

  if (/\bpepsi\b/.test(n)) {
    return {
      liquid: "#1f1c1d",
      cap: "#0b4ea2",
      labelBg: "#004b93",
      labelText: "#ffffff",
      label: "PEPSI",
      shape: "bottle",
      tag,
    };
  }
  if (/\b(marinda|mirinda)\b/.test(n)) {
    return {
      liquid: "#ff7a00",
      cap: "#009640",
      labelBg: "#009640",
      labelText: "#ffffff",
      label: "MIR",
      shape: "bottle",
      tag,
    };
  }
  if (n.includes("mineral water")) {
    return {
      liquid: "#bae6fd",
      cap: "#0284c7",
      labelBg: "#0ea5e9",
      labelText: "#ffffff",
      label: "H2O",
      shape: "water",
      tag,
    };
  }
  if (n.includes("7up mint")) {
    return {
      liquid: "#a7f3d0",
      cap: "#047857",
      labelBg: "#047857",
      labelText: "#ffffff",
      label: "MINT",
      shape: "bottle",
      tag: tag || "1.5L",
    };
  }
  if (/\b7up\b/.test(n)) {
    return {
      liquid: "#d9f99d",
      cap: "#16a34a",
      labelBg: "#15803d",
      labelText: "#ffffff",
      label: "7UP",
      shape: "bottle",
      tag,
    };
  }
  if (/\bdew\b/.test(n)) {
    return {
      liquid: "#bef264",
      cap: "#15803d",
      labelBg: "#14532d",
      labelText: "#d9f99d",
      label: "DEW",
      shape: "bottle",
      tag,
    };
  }
  if (n.includes("cola next")) {
    return {
      liquid: "#271c19",
      cap: "#b91c1c",
      labelBg: "#b91c1c",
      labelText: "#ffffff",
      label: "NEXT",
      shape: "bottle",
      tag,
    };
  }
  if (n.includes("fizz up")) {
    return {
      liquid: "#ccfbf1",
      cap: "#0f766e",
      labelBg: "#0d9488",
      labelText: "#ffffff",
      label: "FIZZ",
      shape: "bottle",
      tag,
    };
  }
  if (/\bsting\b/.test(n)) {
    return {
      liquid: "#dc2626",
      cap: "#991b1b",
      labelBg: "#18181b",
      labelText: "#fca5a5",
      label: "STING",
      shape: "bottle",
      tag,
    };
  }
  if (/\bslice\b/.test(n)) {
    return {
      liquid: "#f59e0b",
      cap: "#ea580c",
      labelBg: "#f97316",
      labelText: "#ffffff",
      label: "SLICE",
      shape: "juice",
      tag,
    };
  }
  if (n.includes("apple juice")) {
    return {
      liquid: "#eab308",
      cap: "#b91c1c",
      labelBg: "#dc2626",
      labelText: "#ffffff",
      label: "JUICE",
      shape: "juice",
      tag,
    };
  }
  return null;
}

function BottleSvg({ spec }: { spec: BottleSpec }) {
  if (spec.shape === "juice") {
    return (
      <svg viewBox="0 0 36 36" className="h-[88%] w-[88%]" aria-hidden="true">
        <rect x="9" y="7" width="18" height="25" rx="2.5" fill={spec.liquid} stroke="#00000018" strokeWidth="1" />
        <path d="M18 3 L18 7" stroke={spec.cap} strokeWidth="2.2" strokeLinecap="round" />
        <rect x="9" y="14" width="18" height="10" fill={spec.labelBg} />
        <text x="18" y="21" textAnchor="middle" fill={spec.labelText} fontSize="5.2" fontWeight="800" fontFamily="system-ui, sans-serif">
          {spec.label}
        </text>
        <rect x="11" y="9" width="2.2" height="4" rx="1" fill="#ffffff55" />
      </svg>
    );
  }
  if (spec.shape === "water") {
    return (
      <svg viewBox="0 0 36 36" className="h-[92%] w-[92%]" aria-hidden="true">
        <rect x="14.5" y="2.5" width="7" height="4" rx="1" fill={spec.cap} />
        <path
          d="M15 6.5 H21 L23 11 V29.5 C23 31.5 21.6 33 19.8 33 H16.2 C14.4 33 13 31.5 13 29.5 V11 Z"
          fill={spec.liquid}
          stroke="#0284c7"
          strokeWidth="0.9"
        />
        <rect x="13" y="16" width="10" height="7" fill={spec.labelBg} />
        <text x="18" y="21" textAnchor="middle" fill={spec.labelText} fontSize="4.6" fontWeight="800" fontFamily="system-ui, sans-serif">
          {spec.label}
        </text>
        <path d="M15 12 V15 M15 24 V29" stroke="#ffffffaa" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 36 36" className="h-[92%] w-[92%]" aria-hidden="true">
      <rect x="14.5" y="2.5" width="7" height="3.8" rx="1" fill={spec.cap} />
      <path
        d="M15 6.3 H21 L23.5 12.2 V29.5 C23.5 31.5 22 33 20 33 H16 C14 33 12.5 31.5 12.5 29.5 V12.2 Z"
        fill={spec.liquid}
        stroke="#00000022"
        strokeWidth="0.8"
      />
      <rect x="12.5" y="16" width="11" height="7.5" fill={spec.labelBg} />
      <text x="18" y="21.3" textAnchor="middle" fill={spec.labelText} fontSize="4.1" fontWeight="800" fontFamily="system-ui, sans-serif">
        {spec.label}
      </text>
      <path d="M15 12.8 V15 M15 24.5 V29.5" stroke="#ffffff55" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function ItemThumbnail({
  name,
  category,
  imageUrl,
  size = "md",
  className = "",
}: ItemThumbnailProps) {
  const sizeClass = SIZE_CLASSES[size];
  const resolvedPhoto = resolveItemPhoto(name, category, imageUrl);

  if (resolvedPhoto) {
    return (
      <img
        src={resolvedPhoto}
        alt={name}
        loading="lazy"
        className={`shrink-0 border border-black/[0.08] bg-white object-cover ${sizeClass} ${className}`}
      />
    );
  }

  const bottle = pickBottleGraphic(name, category);
  if (bottle) {
    return (
      <span
        aria-hidden="true"
        className={`relative inline-flex shrink-0 select-none items-center justify-center border border-black/[0.08] bg-white ${sizeClass} ${className}`}
      >
        <BottleSvg spec={bottle} />
        {bottle.tag && size !== "lg" && (
          <span
            className="absolute -bottom-1 -right-1 rounded px-1 py-[1px] text-[8px] font-bold leading-none text-white"
            style={{ backgroundColor: bottle.cap }}
          >
            {bottle.tag}
          </span>
        )}
      </span>
    );
  }

  const visual = pickVisual(name, category);
  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex shrink-0 select-none items-center justify-center border ${visual.bg} ${visual.border} ${sizeClass} ${className}`}
    >
      <span className="leading-none">{visual.symbol}</span>
      {visual.tag && size !== "lg" && (
        <span
          className={`absolute -bottom-1 -right-1 rounded px-1 py-[1px] text-[8px] font-bold leading-none text-white ${
            visual.tagBg || "bg-foreground"
          }`}
        >
          {visual.tag}
        </span>
      )}
    </span>
  );
}
