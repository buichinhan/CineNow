import React from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';

export default function CancelModal({
  visible,
  ticket,
  onClose,
  onConfirm,
  loading = false,
}) {
  if (!ticket) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <View style={styles.modalContainer}>
          <View style={styles.iconContainer}>
            <Text style={styles.warningIcon}>!</Text>
          </View>

          <Text style={styles.title}>Xác nhận hủy vé?</Text>

          <Text style={styles.description}>
            Yêu cầu cần Nhân viên duyệt và chỉ đủ điều kiện khi gửi trước giờ chiếu hơn 30 phút.
          </Text>

          <View style={styles.ticketInfo}>
            <Text style={styles.movieTitle}>
              {ticket.movieTitle}
            </Text>

            <Text style={styles.infoText}>
              Mã vé: {ticket.bookingCode}
            </Text>

            <Text style={styles.infoText}>
              Suất chiếu: {ticket.time} - {ticket.date}
            </Text>

            <Text style={styles.infoText}>
              Ghế: {ticket.seats.join(', ')}
            </Text>
          </View>

          <Text style={styles.policy}>
            Nếu được duyệt, điểm/voucher sẽ được xử lý theo quy định. Tiền vé đã thanh toán do Admin xử lý riêng.
          </Text>

          <View style={styles.buttonContainer}>
            <TouchableOpacity
              style={styles.keepButton}
              onPress={onClose}
              activeOpacity={0.8}
            >
              <Text style={styles.keepButtonText}>Giữ vé</Text>
            </TouchableOpacity>

          <TouchableOpacity
  style={[
    styles.cancelButton,
    loading && { opacity: 0.5 },
  ]}
  onPress={() => onConfirm(ticket.id)}
  disabled={loading}
  activeOpacity={0.8}
>
  <Text style={styles.cancelButtonText}>
    {loading ? 'Đang hủy vé...' : 'Xác nhận hủy'}
  </Text>
</TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContainer: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#1A1A1A',
    borderRadius: 18,
    padding: 20,
    borderWidth: 1,
    borderColor: '#353535',
  },
  iconContainer: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#351719',
    justifyContent: 'center',
    alignItems: 'center',
    alignSelf: 'center',
    marginBottom: 12,
  },
  warningIcon: {
    color: '#E50914',
    fontSize: 30,
    fontWeight: 'bold',
  },
  title: {
    color: '#FFFFFF',
    fontSize: 21,
    fontWeight: 'bold',
    textAlign: 'center',
    marginBottom: 8,
  },
  description: {
    color: '#AAAAAA',
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 18,
  },
  ticketInfo: {
    backgroundColor: '#242424',
    padding: 14,
    borderRadius: 12,
    marginBottom: 14,
  },
  movieTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: 'bold',
    marginBottom: 8,
  },
  infoText: {
    color: '#BDBDBD',
    fontSize: 13,
    marginTop: 5,
  },
  policy: {
    color: '#777777',
    fontSize: 11,
    lineHeight: 17,
    marginBottom: 18,
  },
  buttonContainer: {
    flexDirection: 'row',
    gap: 10,
  },
  keepButton: {
    flex: 1,
    height: 46,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#444444',
    justifyContent: 'center',
    alignItems: 'center',
  },
  keepButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  cancelButton: {
    flex: 1,
    height: 46,
    borderRadius: 10,
    backgroundColor: '#E50914',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: 'bold',
  },
});