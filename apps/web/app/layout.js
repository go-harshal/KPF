import './globals.css';

export const metadata = {
  title: 'KPF Management Portal',
  description: 'Kunal Poultry Farms management portal (development scaffold)',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
