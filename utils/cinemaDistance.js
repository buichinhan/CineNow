const EARTH_RADIUS_KM = 6371.0088;

export function isValidCoordinates(latitude, longitude) {
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function toRadians(degrees) {
  return degrees * Math.PI / 180;
}

export function calculateCinemaDistance(
  userLatitude,
  userLongitude,
  cinemaLatitude,
  cinemaLongitude
) {
  if (
    !isValidCoordinates(userLatitude, userLongitude) ||
    !isValidCoordinates(cinemaLatitude, cinemaLongitude)
  ) {
    return null;
  }

  const lat1 = toRadians(userLatitude);
  const lat2 = toRadians(cinemaLatitude);

  const deltaLat = toRadians(
    cinemaLatitude - userLatitude
  );

  const deltaLon = toRadians(
    cinemaLongitude - userLongitude
  );

  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) *
    Math.cos(lat2) *
    Math.sin(deltaLon / 2) ** 2;

  const safeA = Math.min(1, Math.max(0, a));

  const c = 2 * Math.atan2(
    Math.sqrt(safeA),
    Math.sqrt(1 - safeA)
  );

  return EARTH_RADIUS_KM * c;
}

export function formatCinemaDistance(distanceKm) {
  if (
    typeof distanceKm !== 'number' ||
    !Number.isFinite(distanceKm) ||
    distanceKm < 0
  ) {
    return null;
  }

  if (distanceKm < 0.01) {
    return 'Dưới 10 m';
  }

  if (distanceKm < 1) {
    return `${Math.round(distanceKm * 1000)} m`;
  }

  return `${distanceKm.toLocaleString('vi-VN', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} km`;
}
