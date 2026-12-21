const noted = new Set<string>();

export const noteCreatedAndCopied = (id: string): void => {
  noted.clear();
  noted.add(id);
};

export const takeCreatedAndCopied = (id: string): boolean => noted.delete(id);
