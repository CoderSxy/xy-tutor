import type { Database } from "../../../../../packages/db/src/client.js";
import {
  educatorProfileInputSchema,
  type EducatorProfileDTO,
  type EducatorProfileGender,
} from "../../../../../packages/contracts/src/educator-profile.js";
import type { AdminInsightScope } from "../../../../../packages/contracts/src/student-insights.js";

const STALE_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

type EducatorProfileRow = {
  student_id: string;
  grade: string | null;
  age: number | null;
  gender: EducatorProfileGender | null;
  curriculum_progress: string | null;
  psychology_notes: string | null;
  school_context: string | null;
  family_context: string | null;
  social_and_self_context: string | null;
  guidance_dos: string | null;
  guidance_donts: string | null;
  updated_at: Date | null;
};

const GENDER_LABELS: Record<EducatorProfileGender, string> = {
  male: "男",
  female: "女",
  unspecified: "未说明",
};

function toDto(
  studentId: string,
  row?: EducatorProfileRow,
  now = Date.now(),
): EducatorProfileDTO {
  const updatedAt = row?.updated_at ? row.updated_at.toISOString() : null;
  const staleReminder = Boolean(
    row?.updated_at && now - row.updated_at.getTime() >= STALE_DAYS_MS,
  );
  return {
    studentId,
    grade: row?.grade ?? null,
    age: row?.age ?? null,
    gender: row?.gender ?? null,
    curriculumProgress: row?.curriculum_progress ?? null,
    psychologyNotes: row?.psychology_notes ?? null,
    schoolContext: row?.school_context ?? null,
    familyContext: row?.family_context ?? null,
    socialAndSelfContext: row?.social_and_self_context ?? null,
    guidanceDos: row?.guidance_dos ?? null,
    guidanceDonts: row?.guidance_donts ?? null,
    updatedAt,
    staleReminder,
  };
}

export type EducatorContextPayload = {
  basicInfo?: {
    年级?: string;
    年龄?: number;
    性别?: string;
    当前进度?: string;
  };
  privateNotes?: {
    心理与情绪底色?: string;
    学校教育情况?: string;
    家庭教育氛围?: string;
    社会与自我教育?: string;
    建议多做?: string;
    避免踩雷?: string;
  };
};

export function buildEducatorContextPayload(
  profile: EducatorProfileDTO | null | undefined,
): EducatorContextPayload | undefined {
  if (!profile) return undefined;
  const basicInfo: EducatorContextPayload["basicInfo"] = {};
  if (profile.grade) basicInfo.年级 = profile.grade;
  if (typeof profile.age === "number") basicInfo.年龄 = profile.age;
  if (profile.gender && profile.gender !== "unspecified") {
    basicInfo.性别 = GENDER_LABELS[profile.gender];
  }
  if (profile.curriculumProgress) basicInfo.当前进度 = profile.curriculumProgress;

  const privateNotes: EducatorContextPayload["privateNotes"] = {};
  if (profile.psychologyNotes) {
    privateNotes.心理与情绪底色 = profile.psychologyNotes;
  }
  if (profile.schoolContext) privateNotes.学校教育情况 = profile.schoolContext;
  if (profile.familyContext) privateNotes.家庭教育氛围 = profile.familyContext;
  if (profile.socialAndSelfContext) {
    privateNotes.社会与自我教育 = profile.socialAndSelfContext;
  }
  if (profile.guidanceDos) privateNotes.建议多做 = profile.guidanceDos;
  if (profile.guidanceDonts) privateNotes.避免踩雷 = profile.guidanceDonts;

  const hasBasic = Object.keys(basicInfo).length > 0;
  const hasNotes = Object.keys(privateNotes).length > 0;
  if (!hasBasic && !hasNotes) return undefined;
  return {
    ...(hasBasic ? { basicInfo } : {}),
    ...(hasNotes ? { privateNotes } : {}),
  };
}

export async function loadEducatorContext(
  db: Database,
  studentId: string,
): Promise<EducatorContextPayload | undefined> {
  const {
    rows: [row],
  } = await db.pool.query<EducatorProfileRow>(
    "SELECT * FROM student_educator_profiles WHERE student_id = $1",
    [studentId],
  );
  if (!row) return undefined;
  return buildEducatorContextPayload(toDto(studentId, row));
}

export class EducatorProfileService {
  constructor(readonly db: Database) {}

  async get(scope: AdminInsightScope): Promise<EducatorProfileDTO> {
    const {
      rows: [row],
    } = await this.db.pool.query<EducatorProfileRow>(
      "SELECT * FROM student_educator_profiles WHERE student_id = $1",
      [scope.studentId],
    );
    return toDto(scope.studentId, row);
  }

  async save(
    scope: AdminInsightScope,
    rawInput: unknown,
  ): Promise<EducatorProfileDTO> {
    const input = educatorProfileInputSchema.parse(rawInput);
    const {
      rows: [row],
    } = await this.db.pool.query<EducatorProfileRow>(
      `INSERT INTO student_educator_profiles(
         student_id, grade, age, gender, curriculum_progress,
         psychology_notes, school_context, family_context, social_and_self_context,
         guidance_dos, guidance_donts, updated_by, updated_at
       ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now())
       ON CONFLICT(student_id) DO UPDATE SET
         grade = EXCLUDED.grade,
         age = EXCLUDED.age,
         gender = EXCLUDED.gender,
         curriculum_progress = EXCLUDED.curriculum_progress,
         psychology_notes = EXCLUDED.psychology_notes,
         school_context = EXCLUDED.school_context,
         family_context = EXCLUDED.family_context,
         social_and_self_context = EXCLUDED.social_and_self_context,
         guidance_dos = EXCLUDED.guidance_dos,
         guidance_donts = EXCLUDED.guidance_donts,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()
       RETURNING *`,
      [
        scope.studentId,
        input.grade ?? null,
        input.age ?? null,
        input.gender ?? null,
        input.curriculumProgress ?? null,
        input.psychologyNotes ?? null,
        input.schoolContext ?? null,
        input.familyContext ?? null,
        input.socialAndSelfContext ?? null,
        input.guidanceDos ?? null,
        input.guidanceDonts ?? null,
        scope.actor.userId,
      ],
    );
    await this.db.pool.query(
      "INSERT INTO audit_events(actor_id,action,details) VALUES($1,'student_educator_profile.update',$2)",
      [scope.actor.userId, JSON.stringify({ studentId: scope.studentId })],
    );
    return toDto(scope.studentId, row);
  }
}
