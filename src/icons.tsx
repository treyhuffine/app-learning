import React from "react";

const draw = (paths: React.ReactNode, width = 1.8) => function Icon({ size = 20 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>;
};
export const ClockIcon = draw(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>);
export const LibraryIcon = draw(<><path d="M5 4h4v16H5zM9 4h4v16H9z" /><path d="m14.5 5.5 3.6-1 3.4 14.6-3.6 1z" /></>);
export const PenIcon = draw(<path d="m4 20 1-4L16.5 4.5l3 3L8 19z" />);
export const SearchIcon = draw(<><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>);
export const CameraIcon = draw(<><path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z" /><circle cx="12" cy="13" r="3.4" /></>);
export const MicIcon = draw(<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></>);
export const QuoteIcon = draw(<path d="M5 17c2.5-1 3.5-3 3.5-5.5H5V6.5h5V12c0 3-1.5 5-4 6zM14 17c2.5-1 3.5-3 3.5-5.5H14V6.5h5V12c0 3-1.5 5-4 6z" fill="currentColor" stroke="none" />);
export const FullIcon = draw(<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />);
export const DownIcon = draw(<path d="m5 9 7 7 7-7" />, 2);
export const KeyboardIcon = draw(<><rect x="3" y="4" width="18" height="11" rx="2.5" /><path d="M7 8h.01M11 8h.01M15 8h.01M8 11.5h8M9.5 18.5 12 21l2.5-2.5" /></>);
export const ChevronIcon = draw(<path d="m9 5 7 7-7 7" />, 2.2);
export const BackIcon = draw(<path d="m15 5-7 7 7 7" />, 2);
export const CloseIcon = draw(<path d="M6 6l12 12M18 6 6 18" />, 2);
export const PlusIcon = draw(<path d="M12 5v14M5 12h14" />, 2);
export const MoreIcon = draw(<path d="M5.5 12h.01M12 12h.01M18.5 12h.01" />, 3);
export const GearIcon = draw(<><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.5" /><circle cx="8" cy="17" r="2.5" /></>);
export const CheckIcon = draw(<path d="m5 12.5 4.5 4.5L19 7.5" />, 2.2);
export const BookIcon = draw(<path d="M12 6.5C10 5 7.5 4.5 4 4.5v13c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2v-13c-3.5 0-6 .5-8 2zM12 6.5v13" />);
export const PodcastIcon = draw(<><circle cx="12" cy="10" r="2" /><path d="M12 15v5M8 14a5.5 5.5 0 1 1 8 0M5.5 16.5a9 9 0 1 1 13 0" /></>);
export const ArticleIcon = draw(<><path d="M6 3h8l5 5v13H6z" /><path d="M14 3v5h5M9 13h7M9 17h5" /></>);
export const VideoIcon = draw(<><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m10.5 9.5 4 2.5-4 2.5z" fill="currentColor" /></>);
export const ChatIcon = draw(<path d="M4 5h16v11H11l-5 4v-4H4z" />);
export const OtherIcon = draw(<><path d="M7 4h10v16l-5-3.5L7 20z" /></>);
