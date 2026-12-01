import React, {
  useState,
  useEffect,
} from 'react';

import {
  View,
  Text,
  ActivityIndicator,
  StyleSheet,
  AppState,
} from 'react-native';

import * as Location from 'expo-location';

import {
  isValidCoordinates,
  calculateCinemaDistance,
  formatCinemaDistance,
} from '../utils/cinemaDistance';

const REFRESH_INTERVAL_MS = 60000;
const LOCATION_TIMEOUT_MS = 15000;
const MAX_ACCURACY_METERS = 1000;

let locationCache = null;
let pendingLocationRequest = null;
let permissionRequested = false;

function createLocationError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

function withTimeout(promise, timeoutMs) {
  let timer;

  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(createLocationError('TIMEOUT'));
      }, timeoutMs);
    }),
  ]).finally(() => {
    clearTimeout(timer);
  });
}

async function acquireLocation() {
  let permission =
    await Location.getForegroundPermissionsAsync();

  if (
    !permission.granted &&
    permission.canAskAgain &&
    !permissionRequested &&
    AppState.currentState === 'active'
  ) {
    permissionRequested = true;

    permission =
      await Location.requestForegroundPermissionsAsync();
  }

  if (!permission.granted) {
    locationCache = null;
    throw createLocationError('DENIED');
  }

  if (AppState.currentState !== 'active') {
    throw createLocationError('INACTIVE');
  }

  const enabled =
    await Location.hasServicesEnabledAsync();

  if (!enabled) {
    locationCache = null;
    throw createLocationError('GPS_DISABLED');
  }

  if (
    locationCache &&
    Date.now() - locationCache.savedAt <
      REFRESH_INTERVAL_MS
  ) {
    return locationCache.coords;
  }

  if (AppState.currentState !== 'active') {
    throw createLocationError('INACTIVE');
  }

  const result =
    await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });

  const coords = result?.coords;

  if (
    !coords ||
    !isValidCoordinates(
      coords.latitude,
      coords.longitude
    )
  ) {
    throw createLocationError('INVALID_LOCATION');
  }

  if (
    typeof coords.accuracy !== 'number' ||
    !Number.isFinite(coords.accuracy) ||
    coords.accuracy < 0 ||
    coords.accuracy > MAX_ACCURACY_METERS
  ) {
    throw createLocationError('LOW_ACCURACY');
  }

  if (
    typeof result.timestamp !== 'number' ||
    !Number.isFinite(result.timestamp) ||
    Math.abs(Date.now() - result.timestamp) >
      REFRESH_INTERVAL_MS
  ) {
    throw createLocationError('STALE_LOCATION');
  }

  if (AppState.currentState !== 'active') {
    throw createLocationError('INACTIVE');
  }

  locationCache = {
    coords: {
      latitude: coords.latitude,
      longitude: coords.longitude,
    },
    savedAt: Date.now(),
  };

  return locationCache.coords;
}

function getUserLocation() {
  if (!pendingLocationRequest) {
    const request = withTimeout(
      acquireLocation(),
      LOCATION_TIMEOUT_MS
    );

    pendingLocationRequest = request;

    const clearRequest = () => {
      if (pendingLocationRequest === request) {
        pendingLocationRequest = null;
      }
    };

    request.then(clearRequest, clearRequest);
  }

  return pendingLocationRequest;
}

export default function CinemaDistance({ cinema }) {
  const [userCoords, setUserCoords] = useState(null);
  const [status, setStatus] = useState('loading');
  const [refreshing, setRefreshing] = useState(false);

  const cinemaLatitude = cinema?.latitude;
  const cinemaLongitude = cinema?.longitude;

  const validCinema = isValidCoordinates(
    cinemaLatitude,
    cinemaLongitude
  );

  useEffect(() => {
    if (!validCinema) {
      setUserCoords(null);
      setStatus('unavailable');
      return;
    }

    let disposed = false;
    let busy = false;
    let timer = null;
    let generation = 0;

    function stopTimer() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    }

    function scheduleNext() {
      stopTimer();

      if (
        disposed ||
        AppState.currentState !== 'active'
      ) {
        return;
      }

      timer = setTimeout(() => {
        timer = null;
        updateDistance();
      }, REFRESH_INTERVAL_MS);
    }

    async function updateDistance() {
      if (
        disposed ||
        busy ||
        AppState.currentState !== 'active'
      ) {
        return;
      }

      busy = true;

      const currentGeneration = generation;

      setRefreshing(true);

      try {
        const coords = await getUserLocation();

        if (
          disposed ||
          currentGeneration !== generation ||
          AppState.currentState !== 'active'
        ) {
          return;
        }

        setUserCoords(coords);
        setStatus('success');

      } catch (error) {
        if (
          disposed ||
          currentGeneration !== generation ||
          AppState.currentState !== 'active'
        ) {
          return;
        }

        setUserCoords(null);

        switch (error?.code) {
          case 'DENIED':
            setStatus('denied');
            break;

          case 'GPS_DISABLED':
            setStatus('disabled');
            break;

          case 'TIMEOUT':
            setStatus('timeout');
            break;

          case 'LOW_ACCURACY':
          case 'STALE_LOCATION':
            setStatus('lowAccuracy');
            break;

          default:
            setStatus('error');
        }

      } finally {
        busy = false;

        if (!disposed) {
          setRefreshing(false);

          if (AppState.currentState === 'active') {
            if (currentGeneration !== generation) {
              updateDistance();
            } else {
              scheduleNext();
            }
          }
        }
      }
    }

    const subscription = AppState.addEventListener(
      'change',
      nextState => {
        if (nextState === 'active') {
          stopTimer();
          updateDistance();
        } else {
          generation += 1;
          stopTimer();
          setRefreshing(false);
          setUserCoords(null);
          setStatus('loading');
        }
      }
    );

    updateDistance();

    return () => {
      disposed = true;
      generation += 1;

      stopTimer();
      subscription.remove();
    };
  }, [
    validCinema,
    cinemaLatitude,
    cinemaLongitude,
  ]);

  if (!validCinema) {
    return null;
  }

  const distanceKm = userCoords
    ? calculateCinemaDistance(
        userCoords.latitude,
        userCoords.longitude,
        cinemaLatitude,
        cinemaLongitude
      )
    : null;

  const formattedDistance =
    formatCinemaDistance(distanceKm);

  const hasDistance =
    status === 'success' &&
    formattedDistance !== null;

  const messages = {
    loading: 'Đang xác định vị trí...',
    denied: 'Chưa được cấp quyền vị trí',
    disabled: 'Vui lòng bật định vị trên thiết bị',
    timeout: 'Chưa lấy được vị trí. Sẽ tự động thử lại.',
    lowAccuracy: 'Vị trí chưa đủ chính xác',
    unavailable: 'Chưa có tọa độ rạp',
    error: 'Chưa xác định được khoảng cách',
  };

  const distanceText =
    formattedDistance === 'Dưới 10 m'
      ? 'Cách bạn dưới 10 m'
      : `Cách bạn khoảng ${formattedDistance}`;

  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <Text style={styles.icon}>📍</Text>

        <View style={styles.content}>
          <Text
            style={[
              styles.message,
              hasDistance && styles.success,
            ]}
          >
            {hasDistance
              ? distanceText
              : messages[status] ||
                messages.error}
          </Text>



          {status === 'denied' && (
            <Text style={styles.caption}>
              Có thể cấp quyền trong Cài đặt điện thoại
            </Text>
          )}
        </View>

        {refreshing && (
          <ActivityIndicator
            size="small"
            color="#4ADE80"
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#14231B',
    borderColor: '#294536',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },

  icon: {
    fontSize: 20,
  },

  content: {
    flex: 1,
  },

  message: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 20,
  },

  success: {
    color: '#4ADE80',
    fontSize: 15,
    fontWeight: '700',
  },

  caption: {
    color: '#A1A1AA',
    fontSize: 11,
    marginTop: 4,
  },

  refreshText: {
    color: '#86A594',
    fontSize: 11,
    marginTop: 5,
  },
});