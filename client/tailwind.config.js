/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: '#E23B4A',
          light: '#F0717C',
          dark: '#C42738',
          muted: '#E23B4A',
        },
        secondary: {
          DEFAULT: '#3A2430',
          light: '#4A3040',
          dark: '#1A1016',
        },
        cherry: {
          200: '#F6B3BA',
          300: '#F0717C',
          400: '#E23B4A',
          500: '#C42738',
          600: '#9E1D2C',
        },
        accent: {
          DEFAULT: '#E23B4A',
          400: '#E23B4A',
          500: '#C42738',
        },
        gold: {
          DEFAULT: '#E8B15A',
          dim: '#C4923E',
        },
        live: {
          DEFAULT: '#3DDC97',
        },
        ink: {
          DEFAULT: '#FFF6F4',
          mut: '#C4A8B0',
        },
        hairline: '#4A3040',
        surface: {
          DEFAULT: '#1A1016',
          2: '#261820',
          950: '#0C070A',
          900: '#1A1016',
          800: '#261820',
          700: '#3A2430',
          600: '#5A3A48',
        },
      },
      fontFamily: {
        display: ['Space Grotesk', 'Inter', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Fira Code', 'monospace'],
      },
      backgroundImage: {
        'cherry-gradient': 'linear-gradient(135deg, #E23B4A 0%, #C42738 100%)',
        'accent-gradient': 'linear-gradient(135deg, #E23B4A 0%, #E8B15A 100%)',
        'gold-gradient': 'linear-gradient(135deg, #E8B15A 0%, #C4923E 100%)',
        'dark-gradient': 'linear-gradient(180deg, #1A1016 0%, #0C070A 100%)',
        'hero-gradient': 'linear-gradient(135deg, #E23B4A 0%, #3A2430 100%)',
      },
      boxShadow: {
        gold: '0 8px 28px -6px rgba(226, 59, 74, 0.45)',
        'gold-sm': '0 3px 14px -4px rgba(226, 59, 74, 0.40)',
        live: '0 8px 28px -6px rgba(61, 220, 151, 0.40)',
        card: '0 1px 2px rgba(0,0,0,0.6), 0 8px 24px -16px rgba(0,0,0,0.95)',
        sheet: '0 -8px 40px -8px rgba(0,0,0,0.7)',
        'gold-focus': '0 0 0 3px rgba(226, 59, 74, 0.35)',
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
          '0%, 100%': { boxShadow: '0 0 12px rgba(226, 59, 74, 0.3)' },
          '50%': { boxShadow: '0 0 28px rgba(232, 177, 90, 0.55)' },
        },
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
};
