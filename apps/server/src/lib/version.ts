/** Version of the running Kanbrigade, set by the deploy workflow in the image; `dev` otherwise. */
export const VERSION = process.env.KANBRIGADE_VERSION || 'dev'
