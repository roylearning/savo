/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        charcoal: {
          50: '#f8fafc',
          100: '#f1f5f9',
          200: '#e2e8f0',
          300: '#cbd5e1',
          400: '#94a3b8',
          500: '#64748b',
          600: '#475569',
          700: '#2b3246',
          800: '#1c2130',
          850: '#141822',
          900: '#0e1117',
          950: '#07090e',
        },
        studio: {
          50: '#f8fafc',
          100: '#f1f5f9',
          200: '#e2e8f0',
          300: '#c7cfdf',
          400: '#9aa5bd',
          500: '#6f7c97',
          600: '#47536d',
          700: '#2b3246',
          800: '#1c2130',
          850: '#141822',
          900: '#0e1117',
          950: '#07090e',
        },
        gold: {
          50: '#fdfbf7',
          100: '#f9f4e6',
          200: '#f2e5c1',
          300: '#e9d396',
          400: '#e0c06a',
          500: '#d4af37', // Standard luxury metallic gold
          600: '#b89428',
          700: '#93731c',
          800: '#6e5416',
          900: '#3e2e0a',
          950: '#1e1603',
        },
        brand: {
          gold: '#d4af37',
          accent: '#d4af37', // Gold primary accent
          amber: '#f59e0b',
          emerald: '#10b981',
          rose: '#f43f5e',
          red: '#d4af37', // Rebrand primary brand-red badges to gold
          sky: '#38bdf8',
        }
      },
      boxShadow: {
        'gold-sm': '0 1px 3px 0 rgba(212, 175, 55, 0.15)',
        'gold-md': '0 4px 14px 0 rgba(212, 175, 55, 0.2)',
        'gold-lg': '0 10px 25px -3px rgba(212, 175, 55, 0.25)',
        'card-dark': '0 4px 20px -2px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.04)',
      }
    },
  },
  plugins: [],
}
