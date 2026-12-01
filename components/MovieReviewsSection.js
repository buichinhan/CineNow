import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  fetchMovieReviewEligibility,
  fetchMovieReviews,
  saveMovieReview,
} from '../api';
import styles from './MovieReviewsSection.styles';

const REASON_MESSAGES = {
  BOOKING_REQUIRED: 'Chỉ khách đã mua vé hợp lệ của phim này mới được đánh giá.',
  PAYMENT_NOT_SETTLED: 'Vé cần được thanh toán thành công trước khi đánh giá.',
  SHOWTIME_NOT_FINISHED: 'Bạn có thể đánh giá sau khi suất chiếu kết thúc.',
  BOOKING_INVALID: 'Vé đã hủy hoặc hoàn tiền không đủ điều kiện đánh giá.',
};

function formatReviewDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleDateString('vi-VN');
}

export default function MovieReviewsSection({
  movieId,
  token,
  onSummaryChange,
}) {
  const [summary, setSummary] = useState({ average: null, count: 0 });
  const [reviews, setReviews] = useState([]);
  const [eligibility, setEligibility] = useState(null);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [eligibilityError, setEligibilityError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saveMessage, setSaveMessage] = useState('');
  const [reloadVersion, setReloadVersion] = useState(0);

  useEffect(() => {
    let active = true;

    async function loadReviews() {
      setLoading(true);
      setError('');
      setEligibilityError('');
      setPage(1);
      setReviews([]);
      setSummary({ average: null, count: 0 });
      setEligibility(null);
      setRating(5);
      setComment('');
      setHasMore(false);

      if (!movieId) {
        const message = 'Không xác định được phim để tải đánh giá.';
        setError(message);
        onSummaryChange?.({ average: null, count: 0, failed: true });
        setLoading(false);
        return;
      }

      try {
        const result = await fetchMovieReviews(movieId);
        if (!active) return;

        setSummary(result.summary);
        setReviews(result.reviews);
        setHasMore(result.pagination.hasMore);
        onSummaryChange?.(result.summary);

        if (token) {
          try {
            const reviewAccess = await fetchMovieReviewEligibility(
              movieId,
              token
            );
            if (!active) return;
            setEligibility(reviewAccess);
            if (reviewAccess.review) {
              setRating(reviewAccess.review.rating);
              setComment(reviewAccess.review.comment || '');
            }
          } catch (eligibilityLoadError) {
            if (!active) return;
            setEligibilityError(eligibilityLoadError.message);
            setEligibility(null);
          }
        } else {
          setEligibility(null);
        }
      } catch (loadError) {
        if (!active) return;
        setError(loadError.message);
        onSummaryChange?.({ average: null, count: 0, failed: true });
      } finally {
        if (active) setLoading(false);
      }
    }

    loadReviews();
    return () => {
      active = false;
    };
  }, [movieId, token, reloadVersion, onSummaryChange]);

  const loadMore = async () => {
    if (!hasMore || loadingMore) return;

    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const result = await fetchMovieReviews(movieId, nextPage);
      setReviews((current) => [...current, ...result.reviews]);
      setPage(nextPage);
      setHasMore(result.pagination.hasMore);
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoadingMore(false);
    }
  };

  const submitReview = async () => {
    if (!token || !eligibility?.eligible || saving) return;

    setSaving(true);
    setSaveError('');
    setSaveMessage('');
    try {
      await saveMovieReview(movieId, token, { rating, comment });
      setSaveMessage(
        ownReview
          ? 'Đánh giá của bạn đã được cập nhật.'
          : 'Đánh giá của bạn đã được đăng.'
      );
      setReloadVersion((version) => version + 1);
    } catch (saveError) {
      setSaveError(saveError.message);
    } finally {
      setSaving(false);
    }
  };

  const eligibleToWrite = Boolean(token && eligibility?.eligible);
  const ownReview = eligibility?.review;

  return (
    <View style={styles.container}>
      <Text style={styles.heading}>Đánh giá & bình luận</Text>

      <View style={styles.summary}>
        <Text style={styles.average}>
          {summary.average === null ? '—' : `${summary.average.toFixed(1)}/5`}
        </Text>
        <Text style={styles.count}>
          {summary.count} đánh giá
        </Text>
      </View>

      {loading && (
        <ActivityIndicator
          color="#E50914"
          style={styles.loader}
        />
      )}
      {!!error && <Text style={styles.error}>{error}</Text>}

      {!token && (
        <Text style={styles.hint}>
          Đăng nhập và có vé hợp lệ để gửi đánh giá.
        </Text>
      )}
      {!!eligibilityError && (
        <Text style={styles.error}>{eligibilityError}</Text>
      )}
      {token && eligibility && !eligibility.eligible && (
        <Text style={styles.hint}>
          {REASON_MESSAGES[eligibility.reason] ||
            'Bạn chưa đủ điều kiện đánh giá phim này.'}
        </Text>
      )}

      {eligibleToWrite && (
        <View style={styles.form}>
          <Text style={styles.formTitle}>
            {ownReview ? 'Chỉnh sửa đánh giá của bạn' : 'Chia sẻ cảm nhận'}
          </Text>
          <View style={styles.starPicker}>
            {[1, 2, 3, 4, 5].map((value) => (
              <TouchableOpacity
                key={value}
                accessibilityRole="button"
                accessibilityLabel={`${value} sao`}
                onPress={() => setRating(value)}
                style={styles.starButton}
              >
                <Text style={value <= rating ? styles.selectedStar : styles.unselectedStar}>
                  ★
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <TextInput
            value={comment}
            onChangeText={setComment}
            placeholder="Viết bình luận (không bắt buộc)"
            placeholderTextColor="#71717A"
            multiline
            maxLength={1000}
            textAlignVertical="top"
            style={styles.input}
          />
          <Text style={styles.characterCount}>{comment.length}/1000</Text>
          {!!saveError && <Text style={styles.error}>{saveError}</Text>}
          {!!saveMessage && <Text style={styles.success}>{saveMessage}</Text>}
          <TouchableOpacity
            accessibilityRole="button"
            disabled={saving}
            onPress={submitReview}
            style={[styles.submitButton, saving && styles.disabledButton]}
          >
            {saving ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.submitButtonText}>
                {ownReview ? 'Cập nhật đánh giá' : 'Đăng đánh giá'}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      )}

      {reviews.map((review) => (
        <View key={review._id} style={styles.reviewCard}>
          <View style={styles.reviewHeader}>
            <Text style={styles.author}>
              {review.authorName || 'Khách hàng'}
              {review.isMine ? ' · Bạn' : ''}
            </Text>
            <Text style={styles.reviewDate}>
              {formatReviewDate(review.createdAt)}
            </Text>
          </View>
          <Text style={styles.reviewStars}>{'★'.repeat(review.rating)}</Text>
          {!!review.comment && (
            <Text style={styles.reviewComment}>{review.comment}</Text>
          )}
        </View>
      ))}

      {!loading && !error && reviews.length === 0 && (
        <Text style={styles.hint}>Phim chưa có đánh giá nào.</Text>
      )}

      {hasMore && (
        <TouchableOpacity
          disabled={loadingMore}
          onPress={loadMore}
          style={styles.moreButton}
        >
          {loadingMore ? (
            <ActivityIndicator color="#E50914" />
          ) : (
            <Text style={styles.moreButtonText}>Xem thêm đánh giá</Text>
          )}
        </TouchableOpacity>
      )}
    </View>
  );
}
