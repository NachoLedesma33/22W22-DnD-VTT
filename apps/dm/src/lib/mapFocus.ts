export function isNewMapFocus(previousMapId: string | null, nextMapId: string | null): boolean {
  return nextMapId !== null && nextMapId !== previousMapId;
}
