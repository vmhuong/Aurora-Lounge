export type ZoneKey = "A" | "B" | "C";

export interface TableSpot {
  id: string;
  x: number;
  y: number;
  cap: string;
  note: string;
  reservedAt: string[];
}

export interface FloorZone {
  key: ZoneKey;
  tabLabel: string;
  name: string;
  img: string;
  description: string;
  spots: TableSpot[];
}

export interface ProductReview {
  id: string;
  name: string;
  date: string;
  stars: number;
  variant: string;
  text: string;
  edited?: boolean;
}

export interface VariantOption {
  label: string;
  price?: number;
  stock?: number;
}

export interface ProductOptionGroup {
  name: string;
  values: VariantOption[];
}

export interface MerchProduct {
  id: string;
  slug: string;
  cat: "coffee" | "cup" | "apparel";
  catLabel: string;
  num: string;
  name: string;
  price: number;
  maxPrice?: number;
  salePrice?: number;
  salePercent?: number;
  salePrices?: Record<string, { salePrice: number; origPrice: number; percent?: number; campaignName?: string }>;
  stock: number;
  rating: number;
  variants: string[];
  variantOptions?: VariantOption[];
  optionGroups?: ProductOptionGroup[];
  variantCombos?: Record<string, { price?: number; stock?: number }>;
  img: string;
  gallery: string[];
  desc: string;
  story: string;
  specs: [string, string][];
  reviews: ProductReview[];
}

export interface StoreEvent {
  slug: string;
  tag: string;
  date: string;
  title: string;
  desc: string;
  img: string;
  time: string;
  startTime?: string;
  endTime?: string;
  zone: string;
  zoneKey?: ZoneKey;
}

export interface StoreStory {
  id: string;
  num: string;
  tag: string;
  title: string;
  excerpt: string;
  img: string;
  href?: string;
  ctaLabel?: string;
  featured?: boolean;
}

export interface CartItem {
  id: string;
  slug: string;
  name: string;
  price: number;
  img: string;
  variant: string;
  qty: number;
  availableVariants?: VariantOption[];
  availableGroups?: ProductOptionGroup[];
  availableCombos?: Record<string, { price?: number; stock?: number }>;
}
