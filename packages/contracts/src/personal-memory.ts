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

export type MemoryProfile = z.infer<typeof memoryProfileInput>;
export type MemoryItem = {
  id: string;
  kind: "preference" | "goal" | "observation";
  content: {
    value?: string;
    skill?: string;
    correct?: number;
    incorrect?: number;
  };
  taskId: string | null;
  updatedAt: string;
};

export type PersonalMemory = {
  enabled: boolean;
  profile: MemoryProfile | null;
  items: MemoryItem[];
};
