/**
 * Logger DIP: where the package writes its diagnostics (#212).
 *
 * The shape is pino's `(fields, message)`, so a pino logger can be passed as it is. Fields are
 * structured data, never interpolated into the message.
 */
export type LogFields = Readonly<Record<string, unknown>>;

export interface Logger {
  debug(fields: LogFields, message: string): void;
  info(fields: LogFields, message: string): void;
  warn(fields: LogFields, message: string): void;
  error(fields: LogFields, message: string): void;
}
