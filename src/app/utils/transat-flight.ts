/** True for an Air Transat flight number (TS plus digits): its legs are never looked up in Air Canada's schedules. */
export function isTransatFlight(flightNumber: string | null | undefined): boolean {
  return !!flightNumber && /^TS\s?\d{1,4}$/i.test(flightNumber.trim());
}
