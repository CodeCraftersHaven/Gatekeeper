export const CONFIG_KEYS = [
    'NODE_ENV',
    'DATABASE_URL',
    'JWT_SECRET',
    'BASE_URL',
    'DISCORD_REDIRECT_URI',
    'DISCORD_TOKEN',
    'DISCORD_CLIENT_ID',
    'DISCORD_CLIENT_SECRET',
    'API_BASE_URL',
    'API_PORT',
    'DASH_PORT',
    'OWNER_IDS',
    'DEFAULT_PREFIX',
    'TWITCH_CLIENT_ID',
    'TWITCH_CLIENT_SECRET',
    'KICK_CLIENT_ID',
    'KICK_CLIENT_SECRET',
    'YOUTUBE_API_KEY',
] as const;

export const OPTIONAL_CONFIG_KEYS = [
    'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET',
    'STRIPE_PAYMENT_LINK_URL',
    'STRIPE_PREMIUM_PRICE_ID',
    'TALLY_ENCRYPTION_KEY',
    'TALLY_UPDATES_USER_ID',
    'PULLS_URL'
] as const;

export type ConfigKey = (typeof CONFIG_KEYS)[number];
export type OptionalConfigKey = (typeof OPTIONAL_CONFIG_KEYS)[number];

export type Struct<T extends object> = {
    [P in keyof T]: (str: string) => T[P];
};
