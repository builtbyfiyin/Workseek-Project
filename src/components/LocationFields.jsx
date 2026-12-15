import React from "react";

// Keep the state list in one place so registration, profiles and job searches
// all use the same Nigerian state options.
export const NIGERIAN_STATES = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa",
  "Benue", "Borno", "Cross River", "Delta", "Ebonyi", "Edo", "Ekiti",
  "Enugu", "Gombe", "Imo", "Jigawa", "Kaduna", "Kano", "Katsina",
  "Kebbi", "Kogi", "Kwara", "Lagos", "Nasarawa", "Niger", "Ogun",
  "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto", "Taraba",
  "Yobe", "Zamfara", "Federal Capital Territory (FCT)"
];

/** Select a state and type any city/town (not limited to a preset city list). */
export default function LocationFields({
  state,
  city,
  onStateChange,
  onCityChange,
  required = true
}) {
  return (
    <>
      <label>
        State
        <select
          value={state || ""}
          onChange={(event) => {
            onStateChange(event.target.value);
            onCityChange("");
          }}
          required={required}
        >
          <option value="">Select state</option>
          {NIGERIAN_STATES.map((item) => (
            <option key={item} value={item}>{item}</option>
          ))}
        </select>
      </label>

      <label>
        City / town
        <input
          type="text"
          value={city || ""}
          onChange={(event) => onCityChange(event.target.value)}
          placeholder={state ? "Type your city or town" : "Select a state first"}
          disabled={!state}
          required={required}
          autoComplete="address-level2"
        />
      </label>
    </>
  );
}
