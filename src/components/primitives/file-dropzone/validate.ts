/**
 * Pure validation core of FileDropzone — typed rejections, accept matching
 * (MIME exact / wildcard / extension), size and collective count rules.
 * Ported behaviors from the react-dropzone reference study (blueprint M5).
 */
export type FileDropzoneErrorCode =
  | "file-invalid-type"
  | "file-too-large"
  | "file-too-small"
  | "too-many-files";

export interface FileDropzoneError {
  /** One of the four built-in codes, or a custom code from `validator`. */
  code: FileDropzoneErrorCode | string;
  message: string;
}

export interface FileRejection {
  file: File;
  errors: FileDropzoneError[];
}

export interface ValidateFilesOptions {
  accept?: Record<string, string[]>;
  maxSize?: number;
  minSize?: number;
  maxFiles?: number;
  multiple?: boolean;
  validator?: (file: File) => FileDropzoneError | FileDropzoneError[] | null;
}

// ---- pure helpers (exported for unit tests and consumer reuse) ----

/**
 * Matches a file against an `accept` map ({mime: [ext...]}): exact MIME,
 * `type/*` wildcard, or extension (case-insensitive). No accept → accepts
 * everything. An empty `file.type` is accepted (Chrome reports "" for some
 * types during drag) — real validation happens again on drop.
 */
export function matchesAccept(file: File, accept?: Record<string, string[]>): boolean {
  const entries = Object.entries(accept ?? {});
  if (entries.length === 0) return true;
  if (file.type === "") {
    // Chrome reports "" for some types during drag — fall back to extension;
    // with no declared extensions there is no way to tell, so accept.
    const exts = entries.flatMap(([, e]) => e);
    if (exts.length === 0) return true;
    return exts.some((ext) => file.name.toLowerCase().endsWith(ext.toLowerCase()));
  }
  return entries.some(([mime, exts]) => {
    if (mime === file.type) return true;
    if (mime.endsWith("/*") && file.type.startsWith(mime.slice(0, -1))) return true;
    return exts.some((ext) => file.name.toLowerCase().endsWith(ext.toLowerCase()));
  });
}

function acceptedExtensions(accept: Record<string, string[]>): string {
  const exts = Object.values(accept).flat();
  return exts.length > 0 ? exts.join(", ") : Object.keys(accept).join(", ");
}

/** The per-file errors: accept, size bounds, then the custom validator. */
function fileErrors(file: File, options: ValidateFilesOptions): FileDropzoneError[] {
  const { accept, maxSize, minSize, validator } = options;
  const errors: FileDropzoneError[] = [];
  if (accept && !matchesAccept(file, accept)) {
    errors.push({
      code: "file-invalid-type",
      message: `File type must be one of ${acceptedExtensions(accept)}`,
    });
  }
  if (maxSize !== undefined && file.size > maxSize) {
    errors.push({ code: "file-too-large", message: `File is larger than ${maxSize} bytes` });
  }
  if (minSize !== undefined && file.size < minSize) {
    errors.push({ code: "file-too-small", message: `File is smaller than ${minSize} bytes` });
  }
  const custom = validator?.(file);
  if (custom) errors.push(...(Array.isArray(custom) ? custom : [custom]));
  return errors;
}

/** The collective limit the accepted files exceed, or undefined when they fit. */
function exceededFileLimit(
  count: number,
  multiple: boolean,
  maxFiles?: number,
): number | undefined {
  if (!multiple && count > 1) return 1;
  if (maxFiles !== undefined && maxFiles >= 1 && count > maxFiles) return maxFiles;
  return undefined;
}

/**
 * Validates files against accept/size/count rules plus an optional custom
 * validator. Per-file errors accumulate; the maxFiles/multiple rule is
 * COLLECTIVE and all-or-nothing: exceeding it rejects EVERY file with
 * `too-many-files` (ported from the reference behavior).
 */
export function validateFiles(
  files: File[],
  options: ValidateFilesOptions = {},
): { accepted: File[]; rejections: FileRejection[] } {
  const accepted: File[] = [];
  const rejections: FileRejection[] = [];
  for (const file of files) {
    const errors = fileErrors(file, options);
    if (errors.length > 0) {
      rejections.push({ file, errors });
    } else {
      accepted.push(file);
    }
  }
  // Collective rule is POST-HOC on the ACCEPTED count (reference fidelity):
  // per-file errors above are preserved; only the accepted overflow converts.
  const limit = exceededFileLimit(accepted.length, options.multiple ?? true, options.maxFiles);
  if (limit !== undefined) {
    for (const file of accepted) {
      rejections.push({
        file,
        errors: [{ code: "too-many-files", message: `Too many files — at most ${limit} allowed` }],
      });
    }
    accepted.length = 0;
  }
  return { accepted, rejections };
}
