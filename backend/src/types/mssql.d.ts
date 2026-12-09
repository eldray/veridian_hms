declare module 'mssql' {
  namespace sql {
    interface QueryResult<T> {
      recordset: T[];
    }

    interface Request {
      input(name: string, type: unknown, value?: unknown): Request;
      query<T = unknown>(statement: string): Promise<QueryResult<T>>;
    }

    class ConnectionPool {
      request(): Request;
      close(): Promise<void>;
    }

    const Int: unknown;
    function NVarChar(length?: number): unknown;
    function connect(config: Record<string, unknown>): Promise<ConnectionPool>;
  }

  export = sql;
}
