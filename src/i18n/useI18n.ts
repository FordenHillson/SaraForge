import { th } from "./th";
import { en } from "./en";

export type Locale = "th" | "en";
export type Dict = typeof th | typeof en;

export function getDict(locale: Locale): Dict {
  return locale === "th" ? th : en;
}
