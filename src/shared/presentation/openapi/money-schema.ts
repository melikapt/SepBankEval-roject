export const moneySchema = {
  type: String,
  pattern: '^(0|[1-9][0-9]{0,18})$',
  example: '9007199254740993',
  description: 'Exact decimal string in Iranian rials.',
} as const;
