import { useEffect, useId, useState } from "react";
import { searchPlaces } from "../lib/api.js";

/** A text box that suggests cities. Calls onChange(null) until one is picked. */
export default function PlaceInput({ label, value, onChange }) {
  const id = useId();
  const [text, setText] = useState("");
  const [options, setOptions] = useState([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");

  const shownText = value ? value.label : text;

  useEffect(() => {
    if (value || text.trim().length < 2) {
      setOptions([]);
      setNote("");
      return;
    }
    // Wait for a pause in typing, and drop the answer if the text changes.
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const places = await searchPlaces(text, controller.signal);
        setOptions(places);
        setActive(0);
        setNote(places.length ? "" : "No city found. Check the spelling.");
      } catch (error) {
        if (error.name !== "AbortError") setNote("Place search is not responding. Try again.");
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, value]);

  function pick(place) {
    onChange(place);
    setText(place.label);
    setOpen(false);
  }

  function handleKeyDown(event) {
    if (!open || !options.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const move = event.key === "ArrowDown" ? 1 : -1;
      setActive((active + move + options.length) % options.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      pick(options[active]);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  const showList = open && options.length > 0;
  return (
    <div className="field place">
      <label htmlFor={id}>{label}</label>
      <input
        id={id} type="text" autoComplete="off" placeholder="City" required
        role="combobox" aria-expanded={showList} aria-controls={`${id}-list`}
        aria-activedescendant={showList ? `${id}-${active}` : undefined}
        value={shownText}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
          onChange(null);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={handleKeyDown}
      />
      {showList && (
        <ul id={`${id}-list`} role="listbox">
          {options.map((place, i) => (
            <li
              key={place.id} id={`${id}-${i}`} role="option" aria-selected={i === active}
              onMouseDown={(event) => {
                event.preventDefault(); // keep focus, so the list is not closed first
                pick(place);
              }}
            >
              {place.label} <span>{place.country}</span>
            </li>
          ))}
        </ul>
      )}
      {note && <p className="note">{note}</p>}
    </div>
  );
}
