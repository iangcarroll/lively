export const offerings = {
  A: ["yearly", "monthly"],
  B: ["yearly_trial", "monthly"],
  C: ["yearly_trial", "weekly"],
} as const;
export type Variant = keyof typeof offerings;

export const planTitles: Record<string, string> = { monthly: "Monthly", yearly: "Yearly", yearly_trial: "Yearly with trial", weekly: "Weekly" };
