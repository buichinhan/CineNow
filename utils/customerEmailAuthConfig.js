export const CUSTOMER_EMAIL_AUTH_ENABLED =
    (
        __DEV__ &&
        process.env.EXPO_PUBLIC_CINENOW_TEST === "true"
    ) ||
    process.env.EXPO_PUBLIC_CINENOW_EMAIL_AUTH_ENABLED === "true";
