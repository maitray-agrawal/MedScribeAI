export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { success: true; data: T }
  | { success: false; errors: ValidationIssue[] };

export interface Schema<T> {
  parseWithPath(value: unknown, path: string): ValidationResult<T>;
  optional(): Schema<T | undefined>;
  nullable(): Schema<T | null>;
  refine(check: (value: T) => boolean, message: string, path?: string): Schema<T>;
}

abstract class BaseSchema<T> implements Schema<T> {
  abstract parseWithPath(value: unknown, path: string): ValidationResult<T>;

  optional(): Schema<T | undefined> {
    return new OptionalSchema(this);
  }

  nullable(): Schema<T | null> {
    return new NullableSchema(this);
  }

  refine(check: (value: T) => boolean, message: string, refinePath = '$'): Schema<T> {
    return new RefinedSchema(this, check, message, refinePath);
  }
}

class OptionalSchema<T> extends BaseSchema<T | undefined> {
  constructor(private readonly inner: Schema<T>) {
    super();
  }

  parseWithPath(value: unknown, path: string): ValidationResult<T | undefined> {
    if (value === undefined) {
      return { success: true, data: undefined };
    }
    return this.inner.parseWithPath(value, path);
  }
}

class NullableSchema<T> extends BaseSchema<T | null> {
  constructor(private readonly inner: Schema<T>) {
    super();
  }

  parseWithPath(value: unknown, path: string): ValidationResult<T | null> {
    if (value === null) {
      return { success: true, data: null };
    }
    return this.inner.parseWithPath(value, path);
  }
}

class RefinedSchema<T> extends BaseSchema<T> {
  constructor(
    private readonly inner: Schema<T>,
    private readonly check: (value: T) => boolean,
    private readonly message: string,
    private readonly refinePath: string
  ) {
    super();
  }

  parseWithPath(value: unknown, path: string): ValidationResult<T> {
    const res = this.inner.parseWithPath(value, path);
    if (!res.success) return res;
    if (!this.check(res.data)) {
      return {
        success: false,
        errors: [
          {
            path: this.refinePath === '$' ? path : `${path}.${this.refinePath}`,
            message: this.message,
          },
        ],
      };
    }
    return res;
  }
}

class StringSchema extends BaseSchema<string> {
  private minLen?: number;
  private maxLen?: number;
  private emailPattern = false;
  private shouldTrim = false;

  min(length: number): StringSchema {
    this.minLen = length;
    return this;
  }

  max(length: number): StringSchema {
    this.maxLen = length;
    return this;
  }

  nonEmpty(): StringSchema {
    return this.min(1);
  }

  trim(): StringSchema {
    this.shouldTrim = true;
    return this;
  }

  email(): StringSchema {
    this.emailPattern = true;
    return this;
  }

  parseWithPath(value: unknown, path: string): ValidationResult<string> {
    if (typeof value !== 'string') {
      return { success: false, errors: [{ path, message: 'Expected a string.' }] };
    }
    const normalized = this.shouldTrim ? value.trim() : value;
    if (this.minLen !== undefined && normalized.length < this.minLen) {
      return {
        success: false,
        errors: [{ path, message: `String length must be at least ${this.minLen}.` }],
      };
    }
    if (this.maxLen !== undefined && normalized.length > this.maxLen) {
      return {
        success: false,
        errors: [{ path, message: `String length must be at most ${this.maxLen}.` }],
      };
    }
    if (this.emailPattern && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
      return {
        success: false,
        errors: [{ path, message: 'Expected a valid email address.' }],
      };
    }
    return { success: true, data: normalized };
  }
}

class NumberSchema extends BaseSchema<number> {
  private minVal?: number;
  private maxVal?: number;
  private mustBeInt = false;

  min(val: number): NumberSchema {
    this.minVal = val;
    return this;
  }

  max(val: number): NumberSchema {
    this.maxVal = val;
    return this;
  }

  int(): NumberSchema {
    this.mustBeInt = true;
    return this;
  }

  parseWithPath(value: unknown, path: string): ValidationResult<number> {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return { success: false, errors: [{ path, message: 'Expected a finite number.' }] };
    }
    if (this.mustBeInt && !Number.isInteger(value)) {
      return { success: false, errors: [{ path, message: 'Expected an integer.' }] };
    }
    if (this.minVal !== undefined && value < this.minVal) {
      return {
        success: false,
        errors: [{ path, message: `Number must be >= ${this.minVal}.` }],
      };
    }
    if (this.maxVal !== undefined && value > this.maxVal) {
      return {
        success: false,
        errors: [{ path, message: `Number must be <= ${this.maxVal}.` }],
      };
    }
    return { success: true, data: value };
  }
}

class BooleanSchema extends BaseSchema<boolean> {
  parseWithPath(value: unknown, path: string): ValidationResult<boolean> {
    if (typeof value !== 'boolean') {
      return { success: false, errors: [{ path, message: 'Expected a boolean.' }] };
    }
    return { success: true, data: value };
  }
}

class EnumSchema<const T extends readonly string[]> extends BaseSchema<T[number]> {
  constructor(private readonly allowed: T) {
    super();
  }

  parseWithPath(value: unknown, path: string): ValidationResult<T[number]> {
    if (typeof value !== 'string' || !this.allowed.includes(value)) {
      return {
        success: false,
        errors: [{ path, message: `Expected one of: ${this.allowed.join(', ')}.` }],
      };
    }
    return { success: true, data: value as T[number] };
  }
}

class ArraySchema<T> extends BaseSchema<T[]> {
  constructor(private readonly itemSchema: Schema<T>) {
    super();
  }

  parseWithPath(value: unknown, path: string): ValidationResult<T[]> {
    if (!Array.isArray(value)) {
      return { success: false, errors: [{ path, message: 'Expected an array.' }] };
    }
    const result: T[] = [];
    const errors: ValidationIssue[] = [];
    for (let i = 0; i < value.length; i += 1) {
      const itemRes = this.itemSchema.parseWithPath(value[i], `${path}[${i}]`);
      if (itemRes.success === false) {
        errors.push(...(itemRes as { success: false; errors: ValidationIssue[] }).errors);
      } else {
        result.push((itemRes as { success: true; data: T }).data);
      }
    }
    if (errors.length > 0) {
      return { success: false, errors };
    }
    return { success: true, data: result };
  }
}

class RecordSchema extends BaseSchema<Record<string, unknown>> {
  parseWithPath(value: unknown, path: string): ValidationResult<Record<string, unknown>> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { success: false, errors: [{ path, message: 'Expected a JSON object.' }] };
    }
    return { success: true, data: { ...(value as Record<string, unknown>) } };
  }
}

class UnionSchema<A, B> extends BaseSchema<A | B> {
  constructor(private readonly left: Schema<A>, private readonly right: Schema<B>) {
    super();
  }

  parseWithPath(value: unknown, path: string): ValidationResult<A | B> {
    const leftRes = this.left.parseWithPath(value, path);
    if (leftRes.success) return leftRes;
    const rightRes = this.right.parseWithPath(value, path);
    if (rightRes.success) return rightRes;
    return {
      success: false,
      errors: [{ path, message: 'Value did not match expected union type.' }],
    };
  }
}

type SchemaMap = Record<string, Schema<unknown>>;
type InferShape<M extends SchemaMap> = {
  [K in keyof M]: M[K] extends Schema<infer V> ? V : never;
};

class ObjectSchema<M extends SchemaMap> extends BaseSchema<InferShape<M>> {
  constructor(private readonly shape: M) {
    super();
  }

  parseWithPath(value: unknown, path: string): ValidationResult<InferShape<M>> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return { success: false, errors: [{ path, message: 'Expected an object.' }] };
    }
    const obj = value as Record<string, unknown>;
    const parsed: Record<string, unknown> = {};
    const errors: ValidationIssue[] = [];

    for (const [key, fieldSchema] of Object.entries(this.shape)) {
      const fieldPath = path === '$' ? key : `${path}.${key}`;
      const res = fieldSchema.parseWithPath(obj[key], fieldPath);
      if (res.success === false) {
        errors.push(...(res as { success: false; errors: ValidationIssue[] }).errors);
      } else if (res.data !== undefined) {
        parsed[key] = res.data;
      }
    }

    if (errors.length > 0) {
      return { success: false, errors };
    }
    return { success: true, data: parsed as InferShape<M> };
  }
}

export const s = {
  string: () => new StringSchema(),
  number: () => new NumberSchema(),
  boolean: () => new BooleanSchema(),
  enum: <const T extends readonly string[]>(values: T) => new EnumSchema(values),
  array: <T>(itemSchema: Schema<T>) => new ArraySchema(itemSchema),
  record: () => new RecordSchema(),
  union: <A, B>(left: Schema<A>, right: Schema<B>) => new UnionSchema(left, right),
  object: <M extends SchemaMap>(shape: M) => new ObjectSchema(shape),
};

export function validateSchema<T>(schema: Schema<T>, payload: unknown): ValidationResult<T> {
  return schema.parseWithPath(payload, '$');
}

/* ============================================================================
 * Domain Request & Response Schemas
 * ============================================================================ */

export const userRoleSchema = s.enum([
  'super_admin',
  'clinic_admin',
  'doctor',
  'receptionist',
  'patient',
]);

export const loginRequestSchema = s.object({
  email: s.string().trim().email(),
  password: s.string().nonEmpty(),
});

export const updateClinicRequestSchema = s
  .object({
    name: s.string().trim().min(2).max(160).optional(),
    address: s.string().trim().max(300).optional(),
    prescriptionHeader: s.record().optional(),
  })
  .refine(
    (val) =>
      val.name !== undefined || val.address !== undefined || val.prescriptionHeader !== undefined,
    'At least one clinic field must be provided for update.'
  );

export const createUserRequestSchema = s.object({
  email: s.string().trim().email(),
  password: s.string().min(8).max(128),
  role: userRoleSchema,
  fullName: s.string().trim().min(2).max(160),
  credentials: s.string().trim().max(120).optional(),
});

export const updateUserRequestSchema = s
  .object({
    role: userRoleSchema.optional(),
    fullName: s.string().trim().min(2).max(160).optional(),
    credentials: s.string().trim().max(120).optional(),
    isActive: s.boolean().optional(),
  })
  .refine(
    (val) =>
      val.role !== undefined ||
      val.fullName !== undefined ||
      val.credentials !== undefined ||
      val.isActive !== undefined,
    'At least one user field must be provided for update.'
  );

export const createPatientRequestSchema = s.object({
  mrn: s.string().trim().min(1).max(64).optional(),
  userId: s.string().trim().min(1).max(128).optional(),
  fullName: s.string().trim().min(1).max(160),
  dobOrAge: s.union(s.string().trim().min(1).max(64), s.number().min(0).max(150)),
  sex: s.string().trim().max(32).optional(),
  medicalHistory: s.string().trim().max(4000).optional(),
  currentMedications: s.string().trim().max(4000).optional(),
  knownAllergies: s.string().trim().max(2000).optional(),
});

export const updatePatientRequestSchema = s
  .object({
    fullName: s.string().trim().min(1).max(160).optional(),
    dobOrAge: s.union(s.string().trim().min(1).max(64), s.number().min(0).max(150)).optional(),
    sex: s.string().trim().max(32).optional(),
    medicalHistory: s.string().trim().max(4000).optional(),
    currentMedications: s.string().trim().max(4000).optional(),
    knownAllergies: s.string().trim().max(2000).optional(),
  })
  .refine(
    (val) =>
      val.fullName !== undefined ||
      val.dobOrAge !== undefined ||
      val.sex !== undefined ||
      val.medicalHistory !== undefined ||
      val.currentMedications !== undefined ||
      val.knownAllergies !== undefined,
    'At least one patient field must be provided.'
  );

export const createEncounterRequestSchema = s.object({
  patientId: s.string().trim().nonEmpty(),
  attendingDoctorId: s.string().trim().nonEmpty().optional(),
  encounterType: s.string().trim().min(2).max(120).optional(),
});

export const allowedAudioMimeTypes = [
  'audio/webm',
  'audio/wav',
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
] as const;

export const audioUploadUrlRequestSchema = s.object({
  mimeType: s.enum(allowedAudioMimeTypes),
  sizeBytes: s.number().int().min(1).max(52428800),
  durationSeconds: s.number().min(0).max(14400).optional(),
});

export const registerAudioRequestSchema = s.object({
  storageKey: s.string().trim().nonEmpty().max(512),
  mimeType: s.enum(allowedAudioMimeTypes),
  sizeBytes: s.number().int().min(1).max(52428800),
  durationSeconds: s.number().min(0).max(14400).optional(),
  sha256: s.string().trim().min(16).max(128).optional(),
});

export const transcribeRequestSchema = s
  .object({
    sourceType: s.enum(['manual', 'asr']).optional(),
    audioAssetId: s.string().trim().nonEmpty().optional(),
    rawText: s.string().trim().min(1).max(200000).optional(),
    languageHint: s.string().trim().min(2).max(32).optional(),
  })
  .refine(
    (val) => Boolean(val.rawText) || Boolean(val.audioAssetId),
    'Either rawText (manual transcript) or audioAssetId (ASR) is required.'
  );

export const prescriptionSchema = s.object({
  medication: s.string().trim().nonEmpty(),
  dosage: s.string().trim(),
  frequency: s.string(),
  instructions: s.string(),
  duration: s.string().optional(),
});

const sectionConfidenceSchema = s.object({
  score: s.number().min(0).max(100),
  reasoning: s.string(),
  missing_information: s.array(s.string()).optional(),
});

export const soapNoteSchema = s.object({
  subjective: s.object({
    chief_complaint: s.string(),
    history_of_present_illness: s.string(),
    review_of_systems: s.string().optional(),
    current_medications: s.array(s.string()),
    allergies: s.array(s.string()),
  }),
  objective: s.object({
    vital_signs: s.string(),
    physical_exam: s.string(),
    labs_and_imaging: s.string(),
  }),
  assessment: s.object({
    primary_diagnosis: s.string(),
    differential_diagnoses: s.array(s.string()),
    clinical_summary: s.string(),
  }),
  plan: s.object({
    prescriptions: s.array(
      s.object({
        medication: s.string(),
        dosage: s.string(),
        frequency: s.string(),
        instructions: s.string(),
        duration: s.string().optional(),
      })
    ),
    diagnostic_tests_ordered: s.array(s.string()),
    patient_education: s.string(),
    follow_up: s.string(),
  }),
  billing_suggestions: s
    .object({
      icd_10_codes: s.array(
        s.object({
          code: s.string(),
          description: s.string(),
          confidence: s.enum(['High', 'Medium', 'Low']),
        })
      ),
      cpt_codes: s.array(
        s.object({
          code: s.string(),
          description: s.string(),
          rationale: s.string(),
        })
      ),
    })
    .optional(),
  safety_alerts: s
    .array(
      s.object({
        type: s.string(),
        severity: s.enum(['High', 'Medium', 'Low']),
        message: s.string(),
      })
    )
    .optional(),
  meta: s
    .object({
      uncertainty_flagged: s.boolean(),
      time_saved_estimate_minutes: s.number().min(0),
    })
    .optional(),
  documentation_confidence: s
    .object({
      overall_score: s.number().min(0).max(100),
      subjective: sectionConfidenceSchema,
      objective: sectionConfidenceSchema,
      assessment: sectionConfidenceSchema,
      plan: sectionConfidenceSchema,
    })
    .optional(),
});

export const pipelineStageRequestSchema = s.object({
  transcriptId: s.string().trim().nonEmpty().optional(),
});

export const verifyNoteRequestSchema = s.object({
  transcriptId: s.string().trim().nonEmpty().optional(),
  versionId: s.string().trim().nonEmpty().optional(),
  soapNote: soapNoteSchema.optional(),
});

export const generateDraftRequestSchema = s.object({
  transcriptId: s.string().trim().nonEmpty().optional(),
  languageHint: s.string().trim().min(2).max(32).optional(),
});

export const editDraftRequestSchema = s.object({
  soapNote: soapNoteSchema,
  status: s.enum(['draft', 'in_review']).optional(),
  editReason: s.string().trim().max(500).optional(),
  billingSuggestions: s
    .array(
      s.object({
        codeType: s.enum(['ICD-10', 'CPT']),
        code: s.string().trim().nonEmpty(),
        description: s.string().trim().nonEmpty(),
        confidence: s.string().optional(),
        rationale: s.string().optional(),
        isConfirmedByDoctor: s.boolean().optional(),
      })
    )
    .optional(),
});

export const approveNoteRequestSchema = s.object({
  versionId: s.string().trim().nonEmpty().optional(),
  attestationNote: s.string().trim().max(500).optional(),
  confirmBillingCodes: s.boolean().optional(),
});

export const rejectNoteRequestSchema = s.object({
  versionId: s.string().trim().nonEmpty().optional(),
  reason: s.string().trim().min(1).max(1000),
});

export const legacyGenerateRequestSchema = s
  .object({
    patientInfo: s
      .object({
        id: s.string().optional(),
        name: s.string().optional(),
        age: s.union(s.number(), s.string()).optional(),
        sex: s.string().optional(),
        gender: s.string().optional(),
        medicalHistory: s.string().optional(),
        currentMedications: s.string().optional(),
        knownAllergies: s.string().optional(),
        encounterType: s.string().optional(),
        clinicLocation: s.string().optional(),
      })
      .optional(),
    transcript: s.string().optional(),
    audioBase64: s.string().optional(),
    audioMimeType: s.string().optional(),
  })
  .refine(
    (val) => Boolean(val.transcript && val.transcript.trim()) || Boolean(val.audioBase64 && val.audioBase64.trim()),
    'Either consultation transcript text or audio input is required.'
  );

export const errorResponseSchema = s.object({
  error: s.string(),
  code: s.string(),
  requestId: s.string(),
});
