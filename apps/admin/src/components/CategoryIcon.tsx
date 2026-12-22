import type { CategoryId } from '@kanaralert/shared';

interface CategoryIconProps {
  category: CategoryId;
  color: string;
}

export function CategoryIcon({ category, color }: CategoryIconProps) {
  switch (category) {
    case 'ticket_control':
      return (
        <svg
          className="category-icon"
          viewBox="0 0 20 20"
          fill="none"
          stroke={color}
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h11A1.5 1.5 0 0 1 17 6.5v2a1.5 1.5 0 0 0 0 3v2a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 13.5v-2a1.5 1.5 0 0 0 0-3v-2Z" />
          <path d="M12 5v10" strokeDasharray="2 2" />
        </svg>
      );
    case 'breakdown':
      return (
        <svg
          className="category-icon"
          viewBox="0 0 20 20"
          fill="none"
          stroke={color}
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path d="M10 3.2 17.5 16H2.5L10 3.2Z" strokeLinejoin="round" />
          <path d="M10 8v3.5" strokeLinecap="round" />
          <circle cx="10" cy="13.8" r="0.8" fill={color} stroke="none" />
        </svg>
      );
    case 'delay_detour':
      return (
        <svg
          className="category-icon"
          viewBox="0 0 20 20"
          fill="none"
          stroke={color}
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="6.8" />
          <path d="M10 6.5V10l2.5 1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'crowding':
      return (
        <svg
          className="category-icon"
          viewBox="0 0 20 20"
          fill="none"
          stroke={color}
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <circle cx="7.5" cy="7" r="2.3" />
          <circle cx="13" cy="7.5" r="1.9" />
          <path d="M3.5 15.5a4 4 0 0 1 8 0" strokeLinecap="round" />
          <path d="M11.8 15.5a3.2 3.2 0 0 1 4.7-2.8" strokeLinecap="round" />
        </svg>
      );
    case 'vehicle_fault':
      return (
        <svg
          className="category-icon"
          viewBox="0 0 20 20"
          fill="none"
          stroke={color}
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path
            d="M12.7 4.2a3.6 3.6 0 0 0-4.4 4.8l-4 4a1.4 1.4 0 0 0 2 2l4-4a3.6 3.6 0 0 0 4.8-4.4l-2 2-1.8-.6-.6-1.8 2-2Z"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'danger':
      return (
        <svg
          className="category-icon"
          viewBox="0 0 20 20"
          fill="none"
          stroke={color}
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path d="M10 2.8 16.2 5.4v4.4c0 3.7-2.6 6.4-6.2 7.4-3.6-1-6.2-3.7-6.2-7.4V5.4L10 2.8Z" />
          <path d="M10 7.2v3.3" strokeLinecap="round" />
          <circle cx="10" cy="13" r="0.8" fill={color} stroke="none" />
        </svg>
      );
  }
}
