import { z } from "zod";

export const educatorProfileGenderSchema = z.enum([
  "male",
  "female",
  "unspecified",
]);
export type EducatorProfileGender = z.infer<typeof educatorProfileGenderSchema>;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v.length ? v : null))
    .nullable()
    .optional();

export const educatorProfileInputSchema = z
  .object({
    grade: optionalText(40),
    age: z.number().int().min(4).max(25).nullable().optional(),
    gender: educatorProfileGenderSchema.nullable().optional(),
    curriculumProgress: optionalText(120),
    psychologyNotes: optionalText(400),
    schoolContext: optionalText(400),
    familyContext: optionalText(400),
    socialAndSelfContext: optionalText(400),
    guidanceDos: optionalText(300),
    guidanceDonts: optionalText(300),
  })
  .strict();

export type EducatorProfileInput = z.infer<typeof educatorProfileInputSchema>;

export type EducatorProfileDTO = {
  studentId: string;
  grade: string | null;
  age: number | null;
  gender: EducatorProfileGender | null;
  curriculumProgress: string | null;
  psychologyNotes: string | null;
  schoolContext: string | null;
  familyContext: string | null;
  socialAndSelfContext: string | null;
  guidanceDos: string | null;
  guidanceDonts: string | null;
  updatedAt: string | null;
  staleReminder: boolean;
};
