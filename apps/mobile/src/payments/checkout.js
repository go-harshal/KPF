// The one place that opens Razorpay's payment window (react-native-razorpay). It is loaded only when someone pays, so a fault in the
// provider's library cannot stop the app from starting. The window's answer is never believed: the server says whether money arrived.
export function openCheckout(options) {
  const loaded = require('react-native-razorpay');
  return (loaded.default ?? loaded).open(options);
}
