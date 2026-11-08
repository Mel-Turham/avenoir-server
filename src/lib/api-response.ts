import type { Response } from "express";
export type PaginationMeta = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

export type SuccessResponse<T> = {
  status: "success";
} & T;

export const sendSuccessResponse = <T extends Record<string, unknown>>(
  res: Response,
  payload: T,
  statusCode = 200,
) => {
  const body: SuccessResponse<T> = {
    status: "success",
    ...payload,
  };
  res.status(statusCode).json(body);
};
export const buildPagination = (
  page: number,
  limit: number,
  total: number,
): PaginationMeta => {
  const totalPages = Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
  };
};
