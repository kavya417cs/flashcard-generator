export const APP_CONFIG = {
  name: "CardCraft",
  storageKey: "cardcraft_state_v1",
  themeKey: "cardcraft_theme",
  maxDeckNameLength: 80,
  maxDeckDescLength: 240,
  maxCardTextLength: 2000,
  maxHintLength: 300,
  maxTagsPerCard: 8,
  maxUploadBytes: 2 * 1024 * 1024, // 2 MB
  maxGeneratedCards: 100,
  aiEndpoint: "/api/generate",
  healthEndpoint: "/api/health",
  deckColors: [
    "#4f46e5", // Indigo
    "#0ea5e9", // Sky
    "#10b981", // Emerald
    "#f59e0b", // Amber
    "#ef4444", // Rose
    "#8b5cf6", // Violet
    "#ec4899", // Pink
    "#14b8a6", // Teal
  ],
};

export function createId(prefix = "id") {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
