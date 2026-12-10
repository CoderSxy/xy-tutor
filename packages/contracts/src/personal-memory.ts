import { z } from "zod";

export const memoryPreferences = [
  "分步讲解",
  "先提问，再提示",
  "多举例子",
] as const;

export const memoryProfileInput = z
  .object({
    goal: z.string().trim().max(120),
    preference: z.enum(memoryPreferences).nullable(),
  })
  .strict();

export const memoryKindSchema = z.enum([
  "preference",
  "goal",
  "observation",
  "pitfall",
  "strength",
]);
export type MemoryKind = z.infer<typeof memoryKindSchema>;

export const memoryExtractionSchema = z.object({
  upsert: z
    .array(
      z.object({
        kind: z.enum(["pitfall", "strength", "preference"]),
        slug: z.string().trim().min(1).max(48),
        label: z.string().trim().min(2).max(60),
        detail: z.string().trim().max(120).optional(),
        topic: z.string().trim().max(40).optional(),
      }),
    )
    .max(3)
    .default([]),
  improve: z.array(z.string().trim().min(1).max(60)).max(3).default([]),
});
export type MemoryExtraction = z.infer<typeof memoryExtractionSchema>;

export type MemoryProfile = z.infer<typeof memoryProfileInput>;
export type MemoryItem = {
  id: string;
  kind: MemoryKind;
  content: {
    value?: string;
    skill?: string;
    correct?: number;
    incorrect?: number;
    label?: string;
    detail?: string;
    topic?: string;
    hitCount?: number;
    status?: "active" | "improved";
  };
  taskId: string | null;
  updatedAt: string;
};

export type PersonalMemory = {
  enabled: boolean;
  profile: MemoryProfile | null;
  items: MemoryItem[];
};
