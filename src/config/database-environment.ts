import * as Joi from 'joi';

export interface DatabaseEnvironment {
  DB_HOST: string;
  DB_PORT: number;
  DB_USERNAME: string;
  DB_PASSWORD: string;
  DB_DATABASE: string;
  DB_ENCRYPT: boolean;
  DB_TRUST_SERVER_CERTIFICATE: boolean;
}

export const databaseEnvironmentFields = {
  DB_HOST: Joi.string().default('localhost'),
  DB_PORT: Joi.number().integer().min(1).max(65535).default(1433),
  DB_USERNAME: Joi.string().default('sa'),
  DB_PASSWORD: Joi.string().min(12).required(),
  DB_DATABASE: Joi.string().default('loan_rescheduling'),
  DB_ENCRYPT: Joi.boolean().default(false),
  DB_TRUST_SERVER_CERTIFICATE: Joi.boolean().default(true),
};

export function validateDatabaseEnvironment(
  input: NodeJS.ProcessEnv,
): DatabaseEnvironment {
  const validated = Joi.object<DatabaseEnvironment>(
    databaseEnvironmentFields,
  ).validate(input, {
    allowUnknown: true,
    stripUnknown: true,
    abortEarly: false,
  });
  if (validated.error) {
    const fields = validated.error.details.map((detail) =>
      detail.path.join('.'),
    );
    throw new Error(
      `Invalid database configuration fields: ${fields.join(', ')}.`,
    );
  }
  return validated.value;
}
