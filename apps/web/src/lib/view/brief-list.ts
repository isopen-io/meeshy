const SHOWN = 3;

/** Une énumération courte, sans mot à traduire : trois éléments au plus, puis « +N ». */
export const briefList = (items: readonly string[], separator = ', '): string =>
  [...items.slice(0, SHOWN), ...(items.length > SHOWN ? [`+${items.length - SHOWN}`] : [])].join(separator);
