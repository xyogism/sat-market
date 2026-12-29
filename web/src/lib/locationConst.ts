/** Location setting constants that client code needs without the RPP tables (see lib/location.ts). */
export const US = "us";
export const LOCATION_COOKIE = "satmarket_location";
export const LOCATION_STORAGE_KEY = "satmarket.location";

export interface LocationGroup {
  label: string;
  options: { id: string; name: string }[];
}
