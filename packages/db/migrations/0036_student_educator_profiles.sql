CREATE TABLE student_educator_profiles (
  student_id uuid PRIMARY KEY REFERENCES student_profiles(id) ON DELETE CASCADE,
  grade text,
  age smallint CHECK (age IS NULL OR (age >= 4 AND age <= 25)),
  gender text CHECK (gender IS NULL OR gender IN ('male', 'female', 'unspecified')),
  curriculum_progress text,
  psychology_notes text,
  school_context text,
  family_context text,
  social_and_self_context text,
  guidance_dos text,
  guidance_donts text,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
