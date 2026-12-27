export interface CityCenter {
  lat: number;
  lng: number;
  defaultAddress: string;
}

export const CITY_CENTERS: Record<string, CityCenter> = {
  bengaluru: {
    lat: 12.9716,
    lng: 77.5946,
    defaultAddress: "MG Road, Bengaluru",
  },
  mumbai: {
    lat: 19.076,
    lng: 72.8777,
    defaultAddress: "Bandra West, Mumbai",
  },
  delhi: {
    lat: 28.6139,
    lng: 77.209,
    defaultAddress: "Connaught Place, Delhi",
  },
  hyderabad: {
    lat: 17.385,
    lng: 78.4867,
    defaultAddress: "Banjara Hills, Hyderabad",
  },
  chennai: {
    lat: 13.0827,
    lng: 80.2707,
    defaultAddress: "T. Nagar, Chennai",
  },
  pune: {
    lat: 18.5204,
    lng: 73.8567,
    defaultAddress: "Koregaon Park, Pune",
  },
};

export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;

export function getCityCenter(city: string): CityCenter {
  const key = city.trim().toLowerCase();
  return CITY_CENTERS[key] ?? CITY_CENTERS.bengaluru;
}

export function normalizeCityName(city: string): string {
  const match = SUPPORTED_CITIES.find(
    (c) => c.toLowerCase() === city.trim().toLowerCase()
  );
  return match ?? city.trim();
}
