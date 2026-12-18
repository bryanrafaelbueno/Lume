import { useEffect, useState } from "react";

const EVENT = "lume:navigate";

export function navigate(path: string, replace = false): void {
  if (replace) window.history.replaceState({}, "", path);
  else window.history.pushState({}, "", path);
  window.dispatchEvent(new Event(EVENT));
}

export function useLocation(): { pathname: string; search: string } {
  const [location, setLocation] = useState({
    pathname: window.location.pathname,
    search: window.location.search,
  });
  useEffect(() => {
    const update = () => setLocation({ pathname: window.location.pathname, search: window.location.search });
    window.addEventListener("popstate", update);
    window.addEventListener(EVENT, update);
    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener(EVENT, update);
    };
  }, []);
  return location;
}

export function Link(props: {
  to: string;
  className?: string;
  children: React.ReactNode;
  title?: string;
  onClick?: () => void;
  "aria-label"?: string;
  style?: React.CSSProperties;
  role?: string;
  id?: string;
  draggable?: boolean;
}) {
  return (
    <a
      href={props.to}
      className={props.className}
      title={props.title}
      style={props.style}
      role={props.role}
      id={props.id}
      draggable={props.draggable}
      aria-label={props["aria-label"]}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        props.onClick?.();
        navigate(props.to);
      }}
    >
      {props.children}
    </a>
  );
}
