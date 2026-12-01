import { StyleSheet } from 'react-native';

export default StyleSheet.create({
  container: {
    marginTop: 24,
    padding: 16,
    borderRadius: 16,
    backgroundColor: '#151518',
  },
  heading: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 12,
  },
  summary: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginBottom: 10,
  },
  average: {
    color: '#FBBF24',
    fontSize: 24,
    fontWeight: '800',
  },
  count: {
    color: '#A1A1AA',
    fontSize: 13,
  },
  loader: {
    marginVertical: 12,
  },
  hint: {
    color: '#A1A1AA',
    fontSize: 13,
    lineHeight: 19,
    marginVertical: 8,
  },
  error: {
    color: '#FCA5A5',
    fontSize: 13,
    lineHeight: 19,
    marginVertical: 8,
  },
  success: {
    color: '#86EFAC',
    fontSize: 13,
    lineHeight: 19,
    marginVertical: 8,
  },
  form: {
    marginTop: 10,
    marginBottom: 14,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#202024',
  },
  formTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  starPicker: {
    flexDirection: 'row',
    marginTop: 8,
    marginBottom: 10,
  },
  starButton: {
    paddingRight: 8,
  },
  selectedStar: {
    color: '#FBBF24',
    fontSize: 28,
  },
  unselectedStar: {
    color: '#52525B',
    fontSize: 28,
  },
  input: {
    minHeight: 88,
    maxHeight: 180,
    padding: 10,
    borderRadius: 8,
    backgroundColor: '#111114',
    color: '#FFFFFF',
    fontSize: 14,
  },
  characterCount: {
    color: '#71717A',
    fontSize: 11,
    textAlign: 'right',
    marginTop: 5,
  },
  submitButton: {
    minHeight: 42,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 10,
    borderRadius: 8,
    backgroundColor: '#E50914',
  },
  disabledButton: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  reviewCard: {
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#333338',
  },
  reviewHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  author: {
    flex: 1,
    color: '#E4E4E7',
    fontSize: 13,
    fontWeight: '700',
  },
  reviewDate: {
    color: '#71717A',
    fontSize: 11,
  },
  reviewStars: {
    color: '#FBBF24',
    fontSize: 15,
    marginTop: 5,
  },
  reviewComment: {
    color: '#D4D4D8',
    fontSize: 14,
    lineHeight: 20,
    marginTop: 5,
  },
  moreButton: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  moreButtonText: {
    color: '#FCA5A5',
    fontWeight: '700',
    fontSize: 13,
  },
});
