/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: '#0FB5AE',
          light: '#3DCDC7',
          dark: '#0C9A94',
          muted: '#0FB5AE',
        },
        secondary: {
          DEFAULT: '#1E2330',
          light: '#2A3142',
          dark: '#171A22',
        },
        cherry: {
          200: '#9BE4E0',
          300: '#3DCDC7',
          400: '#0FB5AE',
          500: '#0C9A94',
          600: '#0A7C77',
        },
        accent: {
          DEFAULT: '#0FB5AE',
          400: '#0FB5AE',
          500: '#0C9A94',
        },
        gold: {
          DEFAULT: '#0FB5AE',
          dim: '#0C9A94',
        },
        live: {
          DEFAULT: '#3DDC97',
        },
        ink: {
          DEFAULT: '#F4F7F8',
          mut: '#A8B3C2',
        },
        hairline: '#2A3142',
        surface: {
          DEFAULT: '#171A22',
          2: '#1E2330',
          950: '#0F1117',
          900: '#171A22',
          800: '#1E2330',
          700: '#2A3142',
          600: '#3A4358',
        },
      },
      fontFamily: {
        display: ['Space Grotesk', 'Inter', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
      },
      backgroundImage: {
        'cherry-gradient': 'linear-gradient(180deg, #0FB5AE 0%, #0C9A94 100%)',
        'accent-gradient': 'linear-gradient(180deg, #0FB5AE 0%, #0C9A94 100%)',
        'gold-gradient': 'linear-gradient(180deg, #0FB5AE 0%, #0C9A94 100%)',
        'dark-gradient': 'linear-gradient(180deg, #171A22 0%, #0F1117 100%)',
        'hero-gradient': 'linear-gradient(180deg, #171A22 0%, #0F1117 100%)',
      },
      boxShadow: {
        gold: '0 8px 28px -6px rgba(15, 181, 174, 0.40)',
        'gold-sm': '0 3px 14px -4px rgba(15, 181, 174, 0.35)',
        live: '0 8px 28px -6px rgba(61, 220, 151, 0.40)',
        card: '0 1px 2px rgba(0,0,0,0.6), 0 8px 24px -16px rgba(0,0,0,0.95)',
        sheet: '0 -8px 40px -8px rgba(0,0,0,0.7)',
        'gold-focus': '0 0 0 3px rgba(15, 181, 174, 0.35)',
      },
      animation: {
        'pulse-slow': 'pulse 3s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'fade-in': 'fadeIn 0.3s ease-in-out',
        'fade-up': 'fadeUp 0.4s cubic-bezier(0.16, 1, 0.3, 1)',
        'scale-in': 'scaleIn 0.45s cubic-bezier(0.16, 1, 0.3, 1)',
        'stamp-in': 'stampIn 0.6s cubic-bezier(0.34, 1.56, 0.64, 1)',
        shimmer: 'shimmer 1.6s linear infinite',
        'ring-spin': 'ringSpin 1s linear infinite',
        'glow-pulse': 'glowPulse 2s ease-in-out infinite',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        fadeUp: {
          '0%': { opacity: '0', transform: 'translateY(16px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        scaleIn: {
          '0%': { opacity: '0', transform: 'scale(0.92)' },
          '100%': { opacity: '1', transform: 'scale(1)' },
        },
        stampIn: {
          '0%': { opacity: '0', transform: 'scale(1.6) rotate(-12deg)' },
          '60%': { opacity: '1' },
          '100%': { opacity: '1', transform: 'scale(1) rotate(-8deg)' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        ringSpin: {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' },
        },
        glowPulse: {
          '0%, 100%': { boxShadow: '0 0 12px rgba(15, 181, 174, 0.3)' },
          '50%': { boxShadow: '0 0 28px rgba(15, 181, 174, 0.5)' },
        },
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
};
