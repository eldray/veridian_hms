/*
  First controlled SQL Server extraction: dbo.Service_List

  Run in the legacy SQL Server database using SSMS.
  Set @LastServiceID = 0 for the first page. For each subsequent page,
  set it to the greatest Service_ID returned in the previous page.

  Output is one JSON array per page. Every field is serialized as text and
  NULLs are retained, so the receiving loader must keep payload values as strings.
  Do not use this script to write to or modify the source database.
*/
SET NOCOUNT ON;

DECLARE @LastServiceID INT = 0;
DECLARE @BatchSize INT = 500;

SELECT
    COUNT_BIG(*) AS TotalSourceRows,
    MIN(Service_ID) AS FirstServiceID,
    MAX(Service_ID) AS LastServiceID
FROM dbo.Service_List;

SELECT
    CONVERT(NVARCHAR(MAX), Service_ID) AS Service_ID,
    CONVERT(NVARCHAR(MAX), Category_ID) AS Category_ID,
    CONVERT(NVARCHAR(MAX), Code) AS Code,
    CONVERT(NVARCHAR(MAX), Description) AS Description,
    CONVERT(NVARCHAR(MAX), result_type_id) AS result_type_id,
    CONVERT(NVARCHAR(MAX), TopUpServiceID) AS TopUpServiceID,
    CONVERT(NVARCHAR(MAX), IsTopUp) AS IsTopUp,
    CONVERT(NVARCHAR(MAX), FinancialCategoryID) AS FinancialCategoryID,
    CONVERT(NVARCHAR(MAX), Guid) AS Guid
FROM dbo.Service_List
WHERE Service_ID > @LastServiceID
ORDER BY Service_ID
OFFSET 0 ROWS FETCH NEXT @BatchSize ROWS ONLY
FOR JSON PATH, INCLUDE_NULL_VALUES;
