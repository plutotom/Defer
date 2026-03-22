/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        forest: {
          950: '#0a1410',
          900: '#111c18',
          800: '#162418',
          700: '#1a3028',
          600: '#243d30',
          500: '#2d5040',
        },
      },
    },
  },
  plugins: [],
};
