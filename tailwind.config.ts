import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    container: {
      center: true,
      padding: '2rem',
      screens: { '2xl': '1400px' },
    },
    extend: {
      colors: {
        // White over the room, so the light shows through every surface.
        border: 'rgb(255 255 255 / calc(0.09 * <alpha-value>))',
        input: 'rgb(255 255 255 / calc(0.16 * <alpha-value>))',
        ring: 'oklch(0.74 0.15 var(--hue) / <alpha-value>)',
        background: 'rgb(11 11 12 / <alpha-value>)',
        foreground: 'rgb(244 244 246 / <alpha-value>)',
        raised: 'rgb(22 22 24 / <alpha-value>)',
        surface: { DEFAULT: 'rgb(255 255 255 / calc(0.045 * <alpha-value>))', foreground: 'rgb(244 244 246 / <alpha-value>)' },
        // The accent of the place, in the steps the interface draws with.
        primary: { DEFAULT: 'oklch(0.74 0.15 var(--hue) / <alpha-value>)', foreground: 'rgb(11 11 12 / <alpha-value>)' },
        tint: { DEFAULT: 'oklch(0.84 0.1 var(--hue) / <alpha-value>)', deep: 'oklch(0.53 0.19 var(--hue) / <alpha-value>)' },
        secondary: { DEFAULT: 'rgb(255 255 255 / calc(0.1 * <alpha-value>))', foreground: 'rgb(244 244 246 / <alpha-value>)' },
        destructive: { DEFAULT: 'rgb(255 138 133 / <alpha-value>)', foreground: 'rgb(11 11 12 / <alpha-value>)' },
        success: { DEFAULT: 'rgb(107 227 164 / <alpha-value>)', foreground: 'rgb(11 11 12 / <alpha-value>)' },
        warning: { DEFAULT: 'rgb(255 196 107 / <alpha-value>)', foreground: 'rgb(11 11 12 / <alpha-value>)' },
        working: 'rgb(79 220 242 / <alpha-value>)',
        muted: { DEFAULT: 'rgb(255 255 255 / calc(0.06 * <alpha-value>))', foreground: 'rgb(255 255 255 / calc(0.64 * <alpha-value>))' },
        accent: { DEFAULT: 'rgb(255 255 255 / calc(0.1 * <alpha-value>))', foreground: 'rgb(244 244 246 / <alpha-value>)' },
        popover: { DEFAULT: 'rgb(30 30 33 / <alpha-value>)', foreground: 'rgb(244 244 246 / <alpha-value>)' },
        card: { DEFAULT: 'rgb(255 255 255 / calc(0.06 * <alpha-value>))', foreground: 'rgb(244 244 246 / <alpha-value>)' },
      },
      borderRadius: { sm: '8px', md: '12px', lg: '14px', xl: '20px', '2xl': '26px', '3xl': '32px' },
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      transitionTimingFunction: { glide: 'cubic-bezier(0.16, 1, 0.3, 1)' },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
        'fade-in': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'pulse-ring': {
          '0%': { transform: 'scale(0.9)', opacity: '0.7' },
          '70%': { transform: 'scale(1.6)', opacity: '0' },
          '100%': { transform: 'scale(1.6)', opacity: '0' },
        },
        // Pip's eyes: open, and now and then not.
        blink: { '0%, 93.5%, 98.3%, 100%': { transform: 'scaleY(1)' }, '95.7%': { transform: 'scaleY(0.08)' } },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
        shimmer: 'shimmer 2s infinite',
        'fade-in': 'fade-in 0.25s ease-out',
        'pulse-ring': 'pulse-ring 1.8s cubic-bezier(0.24, 0, 0.38, 1) infinite',
        blink: 'blink 4.6s infinite',
      },
    },
  },
  plugins: [require('tailwindcss-animate'), require('@tailwindcss/container-queries')],
};

export default config;
