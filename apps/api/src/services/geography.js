// PIN serviceability. NO geography master exists yet (states, districts, PIN codes and which PINs the farm serves are owner data,
// Phase 3), and the owner's rule is to assume no PIN coverage. Until a real source is plugged in, nothing is serviceable, so
// registration is refused (422 PIN_NOT_SERVICEABLE) instead of accepting an address nobody validated. Tests inject their own.
export function createFailClosedGeography() {
  return Object.freeze({ isServiceablePin: async () => false });
}
