/* eslint-env jest */
// Stand-in for react-native-razorpay, used only by Jest (see jest.config.js). A test says what the window does.
const RazorpayCheckout = { open: jest.fn(async () => ({})) };
module.exports = { __esModule: true, default: RazorpayCheckout };
