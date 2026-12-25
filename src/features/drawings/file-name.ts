/** Names can hold characters no file system allows in a file name. */
export const safeFileName = (name: string) => name.replace(/[\\/:*?"<>|]/g, "-")
