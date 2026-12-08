import { Platform } from 'react-native';

// Backend local
export const SERVER_IP = '192.168.1.96';

export const LOCAL_API_BASE_URL = Platform.select({
  web: 'http://localhost:3000/api',
  android: 'http://10.0.2.2:3000/api',
  ios: 'http://localhost:3000/api',
  default: `http://${SERVER_IP}:3000/api`,
});

// Backend Render
export const RENDER_API_BASE_URL =
  'https://cinenow-backend-9on6.onrender.com/api';

// Single Cinema TEST
const isTestMode =
  __DEV__ &&
  process.env.EXPO_PUBLIC_CINENOW_TEST === 'true';

const testApiUrl =
  process.env.EXPO_PUBLIC_CINENOW_TEST_API_URL;

if (isTestMode && !testApiUrl) {
  throw new Error('Missing CineNow TEST API URL');
}

export const API_BASE_URL = isTestMode
  ? testApiUrl.replace(/\/+$/, '')
  : RENDER_API_BASE_URL;
