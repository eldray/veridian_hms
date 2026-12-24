-- ===== VIEW: dbo.CardView =====

create view CardView
as
	select
		 Name  = p.First_Name + isnull(' ' + p.Middle_Name,'') + ' '  + p.Last_Name
		,Gender = g.Description
		,FolderNumber = p.Folder_No
		,Photo = p.Photo
		,DateOfBirth = dbo.FnFormat$(p.Birth_Dt,'dd-MMM-yyyy')
	from Patients p, Gender g
	where p.Gender_ID = g.Gender_ID
	and p.PrintCard = 1

GO

-- ===== VIEW: dbo.DateView =====

create view DateView
as
select [Date] = convert(date, getdate())

GO

-- ===== VIEW: dbo.PatientPayView =====
create view PatientPayView
as
	select
		 ReceiptID = H.Receipt_ID
		,PatientID = H.Patient_ID
		,Payment_Dt = H.Payment_Dt
		,Time = H.Payment_Tm
		,Description =  convert(varchar(200), h.Description)
		,Debit = (CASE WHEN J.Value < 0 THEN H.Amt ELSE 0 END)
		,Credit = (CASE WHEN J.Value > 0 THEN H.Amt ELSE 0 END)
		,Amt = J.Value * H.Amt
		,Branch_ID =  H.Branch_ID
		,Create_Dt = H.Create_Dt
		,Create_By = H.Create_By
		,TranLogID = h.tran_log_id
		,CustomerName = (select CustomerName from Item_Tran_Log l where l.tran_log_id = h.tran_log_id)
	from Patient_Pmt_History H, Payment_Journal J
	where H.Journal_ID = J.Journal_ID

GO

-- ===== VIEW: dbo.vw_alerts =====

CREATE view vw_alerts
as
	select 
		 id =  1
		,description = 'Expired Card(s)'
		,items =
					(
				select count(1) from Patient_Cards
				where End_Dt < CONVERT(date,getdate())
				and Status_ID = 1
				)
	union all
	select 
		 id =  2
		,description = 'Uncompleted Claim(s)'
		,items =
					(
				select count(1) from Attendance
				where End_Dt < CONVERT(date,getdate())
				and Status_ID = 2
				)

	union all
	select 
		 id =  3
		,description = 'Request(s) Awaiting Supply'
		,items =
					(
				select count(1) from requests r
				where r.status_id in (4)
				and r.supply_warehouse_id = dbo.My_WareHouse_ID()
				)
				
	union all
	select 
		 id =  4
		,description = 'Request(s) Pending Submission'
		,items =
					(
				select count(1) from requests r
				where r.status_id in (2)
				and r.request_warehouse_id = dbo.My_WareHouse_ID()
				)
				
	union all
	select 
		 id =  5
		,description = 'Drugs/Consumable(s) about to Expire'
		,items =
					(
						select isnull(SUM(qty_left),0) from VW_Inventory_Stock
						where WareHouse_ID = dbo.My_WareHouse_ID()
						and datediff(day, GETDATE(),Expiry_Dt) < 15
						and datediff(day, GETDATE(),Expiry_Dt) > 1
				)
				
	union all
	select 
		 id =  6
		,description = 'Drugs/Consumables Expired'
		,items =
					(
						select isnull(SUM(qty_left),0) from VW_Inventory_Stock
						where WareHouse_ID = dbo.My_WareHouse_ID()
						and datediff(day, GETDATE(),Expiry_Dt) < 1
				)

GO

-- ===== VIEW: dbo.VW_Attendance_1 =====

CREATE VIEW [dbo].[VW_Attendance_1]
AS
SELECT 
	 Attendance_ID = A.Attendance_ID
	,Folder_No	= P.Folder_No
	,Card_No	= C.Card_No
	,Full_Name	= P.Full_Name
	,Gender		= P.Gender
	,Age		= DBO.FORMAT_QTY(DATEDIFF(YEAR, P.BIRTH_DT, A.START_DT)) + ' yr(s)'
	,OPD_IPD	= OI.Code
	,Pay_Mode	= B.Name
	,Accreditor_Name		= (SELECT Name FROM Accreditors WHERE Accreditor_ID = A.Accreditor_ID)
	,Status			= S.Description
	,Period			= DBO.Format_Date(A.START_DT, 'DDD DD MMM, YYYY') + ' / ' + DBO.Format_Date(A.End_Dt, 'DDD DD MMM, YYYY')
	,Start_Dt		= A.START_DT
	,End_Dt			= A.End_Dt
	,Accreditor_ID	= A.Accreditor_ID
	,Patient_ID		= A.Patient_ID 
FROM Attendance A, VW_Patient_2 P, Billing_Modules B
,Patient_Cards C, OPD_IPD OI, Attendance_Types T
,Attendance_Status S
WHERE A.Patient_ID = P.Patient_ID
AND A.Card_ID = C.Card_ID
AND A.OPD_IPD_ID = OI.OPD_IPD_ID
AND A.Attendance_Type_ID =  T.Attendance_Type_ID
AND A.Status_ID = S.Status_ID
AND A.Billing_Module_ID = B.Billing_Module_ID

GO

-- ===== VIEW: dbo.VW_Attendance_2 =====


CREATE VIEW [dbo].[VW_Attendance_2]
AS
SELECT 
	 Attendance_ID = A.Attendance_ID
	,Folder_No	= P.Folder_No
	,Card_No	= C.Card_No
	,Full_Name	= P.Full_Name
	,OPD_IPD	= OI.Code
	,Pay_Mode	= B.Name
	,Accreditor_Name		= (SELECT Name FROM Accreditors WHERE Accreditor_ID = A.Accreditor_ID)
	,Status			= S.Description
	,Start_Dt		= A.START_DT
	,End_Dt			= A.End_Dt
	,Accreditor_ID	= A.Accreditor_ID
	,Patient_ID		= A.Patient_ID 
	,OPD_IPD_ID = OI.OPD_IPD_ID
	,Billing_Module_ID = A.Billing_Module_ID
FROM Attendance A, VW_Patient_2 P, Billing_Modules B
,Patient_Cards C, OPD_IPD OI, Attendance_Types T
,Attendance_Status S
WHERE A.Patient_ID = P.Patient_ID
AND A.Card_ID = C.Card_ID
AND A.OPD_IPD_ID = OI.OPD_IPD_ID
AND A.Attendance_Type_ID =  T.Attendance_Type_ID
AND A.Status_ID = S.Status_ID
AND A.Billing_Module_ID = B.Billing_Module_ID


GO

-- ===== VIEW: dbo.VW_Attendance_Diagnosis =====

CREATE VIEW VW_Attendance_Diagnosis
AS
SELECT
	ID = A.ID
	,Attendance_ID = A.Attendance_ID
	,Date = A.Diagnosis_Dt
	,Service_ID =  D.Service_ID
	,Amt = A.Amt
FROM Attendance_Diagnosis A, VW_Diagnosis_List D
WHERE A.Diagnosis_ID = D.Diagnosis_ID
GO

-- ===== VIEW: dbo.VW_Diagnosis_List =====

CREATE VIEW [dbo].[VW_Diagnosis_List]
AS
SELECT 
	 Diagnosis_ID = D.Diagnosis_ID
	,GDRG = S.Code
	,ICD = D.Code
	,Diagnosis = D.Name
	,Service_ID = S.Service_ID
FROM Diagnosis_List D, Service_List S
WHERE D.Service_ID = S.Service_ID

GO

-- ===== VIEW: dbo.VW_Inventory =====





CREATE VIEW [dbo].[VW_Inventory]
AS
/* INVOICE ITEMS */
SELECT 
	 Detail_Log_ID		= I.Detail_Log_ID
	,Tran_Log_ID		= I.Tran_Log_ID
	,Invoice_Item_ID	= I.Invoice_Item_ID
	,Invoice_ID			= V.Invoice_ID
	,Invoice_No			= V.Invoice_No
	,Part_No			= I.Part_No
	,Product_Package_ID = I.Product_Package_ID 
	,Product_Name		= PT.Name
	,Issue_Size			= P.Description
	,Issue_Dt			= CONVERT(DATE, V.Create_Dt)
	,Package_ID			= PP.Package_ID
	,Qty				= I.Qty * T.Value
	,Unit_Amt			= I.Unit_Amt
	,Amt				= I.Net_Amt * T.Value
	,Expiry_Dt			= I.Expiry_Dt
	,Tran_Type			= T.Description
	,Create_By			= V.Create_By
	,Create_Dt			= V.Create_Dt
	,WareHouse_ID		= I.WareHouse_ID
	,Description		= L.Remarks
FROM Invoice_Items I, Invoice V, Invoice_Status S, Item_Tran_Log L
,Tran_Types T,Product_Packages PP, Product_Types PT, Packages P
WHERE I.Invoice_ID = V.Invoice_ID
AND V.Status_ID = S.Status_ID
AND I.Product_Package_ID = PP.Product_Package_ID
AND PP.Package_ID = P.Package_ID
AND PP.Product_Type_ID = PT.Product_Type_ID
AND I.Tran_Log_ID = L.Tran_Log_ID
AND L.Tran_Type_ID = T.Tran_Type_ID
AND S.Get_Value = 1

UNION ALL

--SELECT * FROM Invoice_Items
/* INVOICE Item_Tran_Details */
SELECT 
	 Detail_Log_ID		= TD.Detail_Log_ID
	,Tran_Log_ID		= L.Tran_Log_ID
	,Invoice_Item_ID	= I.Invoice_Item_ID
	,Invoice_ID			= V.Invoice_ID
	,Invoice_No			= V.Invoice_No
	,Part_No			= I.Part_No
	,Product_Package_ID = I.Product_Package_ID 
	,Product_Name		= PT.Name
	,Issue_Size			= P.Description
	,Issue_Dt			= CONVERT(DATE, TD.Create_Dt)
	,Package_ID			= PP.Package_ID
	,Qty				= TD.Qty * T.Value * LS.Status_Value
	,Unit_Amt			= I.Unit_Amt
	,Amt				= I.Unit_Amt * TD.Qty * T.Value * LS.Status_Value
	,Expiry_Dt			= I.Expiry_Dt
	,Tran_Type			= T.Description
	,Create_By			= TD.Create_By
	,Create_Dt			= TD.Create_Dt
	,WareHouse_ID		= TD.WareHouse_ID
	,Description		= L.Remarks
FROM Item_Tran_Details TD, Invoice_Items I, Invoice V, Item_Tran_Log L, Tran_Status LS
,Item_Detail_Log DL,Tran_Types T,Product_Packages PP, Product_Types PT, Packages P
WHERE TD.Invoice_Item_ID = I.Invoice_Item_ID
AND TD.Detail_Log_ID = DL.Detail_Log_ID
AND DL.Tran_Log_ID = L.Tran_Log_ID
AND L.Status_ID = LS.Status_ID
AND L.Tran_Type_ID = T.Tran_Type_ID 
AND I.Invoice_ID = V.Invoice_ID
AND I.Product_Package_ID = PP.Product_Package_ID
AND PP.Package_ID = P.Package_ID
AND PP.Product_Type_ID = PT.Product_Type_ID

--SELECT * FROM Item_Tran_Log
--SELECT * FROM Tran_Status

UNION ALL

/* INVOICE Item_Tran_Details_2 */
SELECT 
	 Detail_Log_ID		= TD.Detail_Log_ID
	,Tran_Log_ID		= L.Tran_Log_ID
	,Invoice_Item_ID	= I.Invoice_Item_ID
	,Invoice_ID			= V.Invoice_ID
	,Invoice_No			= V.Invoice_No
	,Part_No			= I.Part_No
	,Product_Package_ID = I.Product_Package_ID 
	,Product_Name		= PT.Name
	,Issue_Size			= P.Description
	,Issue_Dt			= TD.Issue_Dt
	,Package_ID			= PP.Package_ID
	,Qty				= TD.Qty * T.Value * LS.Status_Value
	,Unit_Amt			= TD.Unit_Amt
	--,Amt				= I.Unit_Amt * TD.Qty * T.Value * LS.Status_Value
	,Amt				= TD.Unit_Amt * TD.Qty * T.Value * LS.Status_Value
	,Expiry_Dt			= I.Expiry_Dt
	,Tran_Type			= T.Description
	,Create_By			= TD.Create_By
	,Create_Dt			= TD.Create_Dt
	,WareHouse_ID		= TD.WareHouse_ID
	,Description		= L.Remarks
FROM Item_Tran_Details_2 TD, Invoice_Items I, Invoice V, Item_Tran_Log L, Tran_Status LS
,Item_Detail_Log DL,Tran_Types T,Product_Packages PP, Product_Types PT, Packages P
WHERE TD.Invoice_Item_ID = I.Invoice_Item_ID
AND TD.Detail_Log_ID = DL.Detail_Log_ID
AND DL.Tran_Log_ID = L.Tran_Log_ID
AND L.Status_ID = LS.Status_ID
AND L.Tran_Type_ID = T.Tran_Type_ID 
AND I.Invoice_ID = V.Invoice_ID
AND I.Product_Package_ID = PP.Product_Package_ID
AND PP.Package_ID = P.Package_ID
AND PP.Product_Type_ID = PT.Product_Type_ID

UNION ALL

--SELECT * FROM Invoice_Items
/* INVOICE Item_Tran_Details */
SELECT 
	 Detail_Log_ID		= TD.Detail_Log_ID
	,Tran_Log_ID		= L.Tran_Log_ID
	,Invoice_Item_ID	= I.Invoice_Item_ID
	,Invoice_ID			= V.Invoice_ID
	,Invoice_No			= V.Invoice_No
	,Part_No			= I.Part_No
	,Product_Package_ID = I.Product_Package_ID 
	,Product_Name		= PT.Name
	,Issue_Size			= P.Description
	,Issue_Dt			= CONVERT(DATE, TD.Create_Dt)
	,Package_ID			= PP.Package_ID
	,Qty				= TD.Qty * T.Value * LS.Status_Value
	,Unit_Amt			= I.Unit_Amt
	,Amt				= I.Unit_Amt * TD.Qty * T.Value * LS.Status_Value
	,Expiry_Dt			= I.Expiry_Dt
	,Tran_Type			= T.Description
	,Create_By			= TD.Create_By
	,Create_Dt			= TD.Create_Dt
	,WareHouse_ID		= TD.WareHouse_ID
	,Description		= L.Remarks
FROM Item_Tran_Details_3 TD, Invoice_Items I, Invoice V, Item_Tran_Log L, Tran_Status LS
,Item_Detail_Log DL,Tran_Types T,Product_Packages PP, Product_Types PT, Packages P
WHERE TD.Invoice_Item_ID = I.Invoice_Item_ID
AND TD.Detail_Log_ID = DL.Detail_Log_ID
AND DL.Tran_Log_ID = L.Tran_Log_ID
AND L.Status_ID = LS.Status_ID
AND L.Tran_Type_ID = T.Tran_Type_ID 
AND I.Invoice_ID = V.Invoice_ID
AND I.Product_Package_ID = PP.Product_Package_ID
AND PP.Package_ID = P.Package_ID
AND PP.Product_Type_ID = PT.Product_Type_ID













GO

-- ===== VIEW: dbo.VW_Inventory_2 =====


CREATE VIEW [dbo].[VW_Inventory_2]
AS
/* INVOICE ITEMS */
SELECT 
	 Detail_Log_ID		= I.Detail_Log_ID
	,Tran_Log_ID		= I.Tran_Log_ID
	,Invoice_Item_ID	= I.Invoice_Item_ID
	,Invoice_ID			= V.Invoice_ID
	,Invoice_No			= V.Invoice_No
	,Part_No			= I.Part_No
	,Product_Package_ID = I.Product_Package_ID 
	,Product_Name		= PT.Name
	,Issue_Size			= P.Description
	,Issue_Dt			= CONVERT(DATE, V.Create_Dt)
	,Package_ID			= PP.Package_ID
	,Qty				= I.Qty * T.Value
	,Unit_Amt			= I.Unit_Amt
	,Amt				= I.Net_Amt * T.Value
	,Expiry_Dt			= I.Expiry_Dt
	,Tran_Type			= T.Description
	,Create_By			= V.Create_By
	,Create_Dt			= V.Create_Dt
	,WareHouse_ID		= I.WareHouse_ID
	,Description		= L.Remarks
FROM Invoice_Items I, Invoice V, Invoice_Status S, Item_Tran_Log L
,Tran_Types T,Product_Packages PP, Product_Types PT, Packages P
WHERE I.Invoice_ID = V.Invoice_ID
AND V.Status_ID = S.Status_ID
AND I.Product_Package_ID = PP.Product_Package_ID
AND PP.Package_ID = P.Package_ID
AND PP.Product_Type_ID = PT.Product_Type_ID
AND I.Tran_Log_ID = L.Tran_Log_ID
AND L.Tran_Type_ID = T.Tran_Type_ID
AND S.Get_Value = 1
and I.WareHouse_ID = dbo.My_WareHouse_ID()
and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = dbo.My_WareHouse_ID())

UNION ALL

/* INVOICE Item_Tran_Details */
SELECT 
	 Detail_Log_ID		= TD.Detail_Log_ID
	,Tran_Log_ID		= L.Tran_Log_ID
	,Invoice_Item_ID	= I.Invoice_Item_ID
	,Invoice_ID			= V.Invoice_ID
	,Invoice_No			= V.Invoice_No
	,Part_No			= I.Part_No
	,Product_Package_ID = I.Product_Package_ID 
	,Product_Name		= PT.Name
	,Issue_Size			= P.Description
	,Issue_Dt			= CONVERT(DATE, TD.Create_Dt)
	,Package_ID			= PP.Package_ID
	,Qty				= TD.Qty * T.Value * LS.Status_Value
	,Unit_Amt			= I.Unit_Amt
	,Amt				= I.Unit_Amt * TD.Qty * T.Value * LS.Status_Value
	,Expiry_Dt			= I.Expiry_Dt
	,Tran_Type			= T.Description
	,Create_By			= TD.Create_By
	,Create_Dt			= TD.Create_Dt
	,WareHouse_ID		= TD.WareHouse_ID
	,Description		= L.Remarks
FROM Item_Tran_Details TD, Invoice_Items I, Invoice V, Item_Tran_Log L, Tran_Status LS
,Item_Detail_Log DL,Tran_Types T,Product_Packages PP, Product_Types PT, Packages P
WHERE TD.Invoice_Item_ID = I.Invoice_Item_ID
AND TD.Detail_Log_ID = DL.Detail_Log_ID
AND DL.Tran_Log_ID = L.Tran_Log_ID
AND L.Status_ID = LS.Status_ID
AND L.Tran_Type_ID = T.Tran_Type_ID 
AND I.Invoice_ID = V.Invoice_ID
AND I.Product_Package_ID = PP.Product_Package_ID
AND PP.Package_ID = P.Package_ID
AND PP.Product_Type_ID = PT.Product_Type_ID
and TD.WareHouse_ID = dbo.My_WareHouse_ID()
and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = dbo.My_WareHouse_ID())

UNION ALL

/* INVOICE Item_Tran_Details_2 */
SELECT 
	 Detail_Log_ID		= TD.Detail_Log_ID
	,Tran_Log_ID		= L.Tran_Log_ID
	,Invoice_Item_ID	= I.Invoice_Item_ID
	,Invoice_ID			= V.Invoice_ID
	,Invoice_No			= V.Invoice_No
	,Part_No			= I.Part_No
	,Product_Package_ID = I.Product_Package_ID 
	,Product_Name		= PT.Name
	,Issue_Size			= P.Description
	,Issue_Dt			= TD.Issue_Dt
	,Package_ID			= PP.Package_ID
	,Qty				= TD.Qty * T.Value * LS.Status_Value
	,Unit_Amt			= TD.Unit_Amt
	--,Amt				= I.Unit_Amt * TD.Qty * T.Value * LS.Status_Value
	,Amt				= TD.Unit_Amt * TD.Qty * T.Value * LS.Status_Value
	,Expiry_Dt			= I.Expiry_Dt
	,Tran_Type			= T.Description
	,Create_By			= TD.Create_By
	,Create_Dt			= TD.Create_Dt
	,WareHouse_ID		= TD.WareHouse_ID
	,Description		= L.Remarks
FROM Item_Tran_Details_2 TD, Invoice_Items I, Invoice V, Item_Tran_Log L, Tran_Status LS
,Item_Detail_Log DL,Tran_Types T,Product_Packages PP, Product_Types PT, Packages P
WHERE TD.Invoice_Item_ID = I.Invoice_Item_ID
AND TD.Detail_Log_ID = DL.Detail_Log_ID
AND DL.Tran_Log_ID = L.Tran_Log_ID
AND L.Status_ID = LS.Status_ID
AND L.Tran_Type_ID = T.Tran_Type_ID 
AND I.Invoice_ID = V.Invoice_ID
AND I.Product_Package_ID = PP.Product_Package_ID
AND PP.Package_ID = P.Package_ID
AND PP.Product_Type_ID = PT.Product_Type_ID
and TD.WareHouse_ID = dbo.My_WareHouse_ID()
and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = dbo.My_WareHouse_ID())

UNION ALL

/* INVOICE Item_Tran_Details */
SELECT 
	 Detail_Log_ID		= TD.Detail_Log_ID
	,Tran_Log_ID		= L.Tran_Log_ID
	,Invoice_Item_ID	= I.Invoice_Item_ID
	,Invoice_ID			= V.Invoice_ID
	,Invoice_No			= V.Invoice_No
	,Part_No			= I.Part_No
	,Product_Package_ID = I.Product_Package_ID 
	,Product_Name		= PT.Name
	,Issue_Size			= P.Description
	,Issue_Dt			= CONVERT(DATE, TD.Create_Dt)
	,Package_ID			= PP.Package_ID
	,Qty				= TD.Qty * T.Value * LS.Status_Value
	,Unit_Amt			= I.Unit_Amt
	,Amt				= I.Unit_Amt * TD.Qty * T.Value * LS.Status_Value
	,Expiry_Dt			= I.Expiry_Dt
	,Tran_Type			= T.Description
	,Create_By			= TD.Create_By
	,Create_Dt			= TD.Create_Dt
	,WareHouse_ID		= TD.WareHouse_ID
	,Description		= L.Remarks
FROM Item_Tran_Details_3 TD, Invoice_Items I, Invoice V, Item_Tran_Log L, Tran_Status LS
,Item_Detail_Log DL,Tran_Types T,Product_Packages PP, Product_Types PT, Packages P
WHERE TD.Invoice_Item_ID = I.Invoice_Item_ID
AND TD.Detail_Log_ID = DL.Detail_Log_ID
AND DL.Tran_Log_ID = L.Tran_Log_ID
AND L.Status_ID = LS.Status_ID
AND L.Tran_Type_ID = T.Tran_Type_ID 
AND I.Invoice_ID = V.Invoice_ID
AND I.Product_Package_ID = PP.Product_Package_ID
AND PP.Package_ID = P.Package_ID
AND PP.Product_Type_ID = PT.Product_Type_ID
and TD.WareHouse_ID = dbo.My_WareHouse_ID()
and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = dbo.My_WareHouse_ID())

GO

-- ===== VIEW: dbo.VW_Inventory_Stock =====


CREATE VIEW [dbo].[VW_Inventory_Stock]
AS
SELECT 
	 I.Invoice_Item_ID
	,I.Invoice_ID
	,V.Invoice_No
	,I.Part_No 
	,Product_Name = PT.Name
	,Package = P.Description
	,Product_Package_ID = I.Product_Package_ID
	,Product_Type_ID = PP.Product_Type_ID
	,Package_ID		= PP.Package_ID
	,WareHouse_Qty = I.WareHouse_Qty_Left
	,WareHouse_Amt = I.WareHouse_Amt_Left
	,Unit_Amt	=  I.Unit_Amt
	,Qty_Left = I.Qty_Left
	,Amt_Left = I.Amt_Left
	,Expiry_Dt = I.Expiry_Dt
	,WareHouse_ID = I.WareHouse_ID
FROM Invoice_Items I, Product_Packages PP, Invoice V, Product_Types PT, Packages P
WHERE I.Invoice_ID = V.Invoice_ID
AND PP.Product_Type_ID = PT.Product_Type_ID
AND PP.Package_ID = P.Package_ID
AND I.Product_Package_ID = PP.Product_Package_ID
AND I.WareHouse_Qty_Left > 0


GO

-- ===== VIEW: dbo.VW_Invoice =====

CREATE VIEW [dbo].[VW_Invoice]
AS
SELECT
	 Invoice_ID = V.Invoice_ID
	,Invoice_No = V.Invoice_No
	,Supplier = S.Name
	,Amount = DBO.FORMAT_MONEY(V.Amt,0)
	,Items = DBO.Format_Qty(V.ITEMS)
	,Submited = DBO.FORMAT_DATE(V.Submited_Dt,'dd-MMM-yyyy')
	,Expected = DBO.FORMAT_DATE(V.Expected_Dt,'dd-MMM-yyyy')
	,Supplied = DBO.FORMAT_DATE(V.Supply_Dt,'dd-MMM-yyyy')
	,Status		= T.Description
	,Create_By	= V.Create_By
	,Created = DBO.FORMAT_DATE(V.Create_Dt,'dd-MMM-yyyy')
	,WareHouse_ID = V.WareHouse_ID
	,Tran_Log_ID = V.Tran_Log_ID
FROM Invoice V, Suppliers S, Invoice_Status T
WHERE V.Supplier_ID = S.Supplier_ID
AND V.Status_ID = T.Status_ID


GO

-- ===== VIEW: dbo.VW_Invoice_1 =====
CREATE VIEW [dbo].[VW_Invoice_1]
AS
SELECT 
	 Invoice_ID = V.Invoice_ID
	,Invoice_No = v.Invoice_No
	,Status		= VS.Description
	,Supplier	= SP.Name
	,Items		= DBO.Format_Qty(V.ITEMS)
	,Amount		= DBO.FORMAT_MONEY(V.Amt,0)
	,Submitted  = DBO.Format_DateTime(V.SUBMITED_DT, 'DDD, DD MMM, yyyy')
	,Expected	= DBO.Format_DateTime(V.Expected_Dt, 'DDD, DD MMM, yyyy')
	,Supplied	= DBO.Format_DateTime(V.Supply_Dt, 'DDD, DD MMM, yyyy')
	,Approved	= V.Approved_By + '  ' +  DBO.Format_DateTime(V.Approved_Dt, 'DDD, DD MMM, yyyy hh:mm TT')
FROM Invoice V, Suppliers SP, Invoice_Status VS
WHERE V.Supplier_ID = SP.Supplier_ID
AND V.Status_ID = VS.Status_ID
and v.archived = 0
AND V.WareHouse_ID = DBO.My_WareHouse_ID()

GO

-- ===== VIEW: dbo.VW_Invoice_Items =====
CREATE VIEW VW_Invoice_Items
AS	
	SELECT 
		 Invoice_Item_ID = I.Invoice_Item_ID
		,Invoice_ID = I.Invoice_ID
		,Product_Package_ID = I.Product_Package_ID
		,Serial_No = I.Part_No
		,Product = PT.Name + ' (' + P.Description + ')'
		,Qty	=  I.Qty
		,Qty_Left = I.Qty_Left
		,Unit_Amt = I.Unit_Amt
		,Amount = I.Net_Amt
		,Expiry_Dt = I.Expiry_Dt
		,Detail_Log_ID = I.Detail_Log_ID
		,Barcode	= I.Barcode
	FROM Invoice_Items I, Product_Packages PP,Packages P, Product_Types PT
	WHERE I.Product_Package_ID =  PP.Product_Package_ID
	AND PP.Package_ID = P.Package_ID
	AND PP.Product_Type_ID = PT.Product_Type_ID

GO

-- ===== VIEW: dbo.VW_Item_Transfer =====


CREATE VIEW [dbo].[VW_Item_Transfer]
AS

	SELECT
		Transfer_ID = T.Transfer_ID
		,Photo = (CASE WHEN T.Dest_WareHouse_ID = DBO.My_WareHouse_ID() 
					THEN (SELECT Photo FROM Photo WHERE Photo_ID = 6)
					WHEN T.Dest_WareHouse_ID != DBO.My_WareHouse_ID() 
					THEN (SELECT Photo FROM Photo WHERE Photo_ID = 7) END)
		,Status = S.Description
		,Description = (CASE WHEN T.Dest_WareHouse_ID = DBO.My_WareHouse_ID() 
						THEN 'Transfer From ' + WS.Name 
						WHEN T.Dest_WareHouse_ID != DBO.My_WareHouse_ID() 
						THEN 'Transfer To ' + W.Name  END )
		,Items = dbo.Format_Qty(T.Qty) + ' / ' + DBO.Format_Money(T.AMT, 1)
		,Created = 'By ' + T.Create_By + ' on ' + DBO.Format_DateTime(T.Create_Dt , 'DDD DD-MMM-yyyy hh:mm tt')
		,Received = 'By ' + T.Receive_By + ' on ' + DBO.Format_DateTime(T.Receive_Dt , 'DDD DD-MMM-yyyy hh:mm tt')
		,Tran_Log_ID = T.Tran_Log_ID
		,transfer_date = DBO.Format_DateTime(T.Create_Dt , 'DDD DD-MMM-yyyy')
		,transfer_time = DBO.Format_DateTime(T.Create_Dt , 'hh:mm tt')
		,transfer_user = dbo.ProperCase(T.Create_By)
		,receipt_date = DBO.Format_DateTime(T.Receive_Dt , 'DDD DD-MMM-yyyy')
		,receipt_time = DBO.Format_DateTime(T.Receive_Dt , 'hh:mm tt')
		,receipt_user = dbo.ProperCase(T.Create_By)
	FROM Item_Transfer T, WareHouses W, Item_Transfer_Status S,WareHouses WS
	WHERE T.Dest_WareHouse_ID = W.WareHouse_ID
	AND T.WareHouse_ID = WS.WareHouse_ID
	AND T.Status_ID = S.Status_ID
	AND T.Can_View = 1





GO

-- ===== VIEW: dbo.vw_nhis_claims =====

create view vw_nhis_claims
as
	select      
		*
		,claimsofficer = (select Claim_Officer_Name from Facility_Branches where Branch_ID = dbo.My_Branch_ID())
		,claimsofficersign = (select Claim_Officer_Sign from Facility_Branches where Branch_ID = dbo.My_Branch_ID())
	FROM  nhis_claims



GO

-- ===== VIEW: dbo.vw_opd_ipd =====


CREATE view [dbo].[vw_opd_ipd]
as
	
	 select
		 id  = OPD_IPD_ID
		,description = code + ' - ' + Description
	 from OPD_IPD
	 
	 union all
	 select id = 0, description = '< All - OPD and IPD >'
	 

GO

-- ===== VIEW: dbo.VW_Patient_1 =====
CREATE VIEW [dbo].[VW_Patient_1]
AS
	SELECT 
		 Patient_ID = P.Patient_ID
		,Folder_No = P.Folder_No
		,Full_Name = P.First_Name + ISNULL( ' ' + P.Middle_Name + ', ', ', ') + P.Last_Name + (CASE WHEN P.TITLE_ID = 1 THEN '' ELSE ' (' + T.DESCRIPTION + ')' END)
		,Gender = G.Description
		--,Age = dbo.Format_Qty(P.AGE)
		,Age = dbo.get_age(p.birth_dt,getdate())
		,DOB = DBO.FORMAT_DATE(P.Birth_Dt, 'DD MMM, yyyy')
		,Mobile_No = P.Mobile_No
		,Photo	  = ISNULL(P.PHOTO, F.Photo)
		,Status	 = S.Description
		,Branch	 = B.Name
		,Balance = DBO.Format_Money(P.BALANCE,0)
	FROM Patients P, Photo F, Gender G, TITLES T, Patient_Status S,Facility_Branches B
	WHERE P.Gender_ID = G.Gender_ID
	AND P.Title_ID = T.Title_ID
	AND P.Status_ID = S.Status_ID
	AND P.Branch_ID = B.Branch_ID
	AND F.Photo_ID = 2


GO

-- ===== VIEW: dbo.VW_Patient_2 =====
CREATE VIEW [dbo].[VW_Patient_2]
AS
	SELECT 
		 Patient_ID = P.Patient_ID
		,Folder_No = P.Folder_No
		,Full_Name = P.First_Name + ISNULL( ' ' + P.Middle_Name + ', ', ', ') + P.Last_Name + (CASE WHEN P.TITLE_ID = 1 THEN '' ELSE ' (' + T.DESCRIPTION + ')' END)
		,Gender = G.Description
		--,Age = dbo.Format_Qty(P.AGE)
		,Age = dbo.get_age(p.birth_dt,getdate())
		,Birth_Dt = P.Birth_Dt
		,Mobile_No = P.Mobile_No
		,Photo	  = ISNULL(P.PHOTO, F.Photo)
		,Status	 = S.Description
		,Branch	 = B.Name
		,Balance = DBO.Format_Money(P.BALANCE,0)
	FROM Patients P, Photo F, Gender G, TITLES T, Patient_Status S,Facility_Branches B
	WHERE P.Gender_ID = G.Gender_ID
	AND P.Title_ID = T.Title_ID
	AND P.Status_ID = S.Status_ID
	AND P.Branch_ID = B.Branch_ID
	AND F.Photo_ID = 2

GO

-- ===== VIEW: dbo.VW_Patient_Amt =====
CREATE view VW_Patient_Amt
AS
select
	 Receipt_ID = H.Receipt_ID
	,Patient_ID = H.Patient_ID
	,Payment_Dt = H.Payment_Dt
	,Time = H.Payment_Tm
	,Description =  convert(varchar(200), h.Description)
	,Debit = (CASE WHEN J.Value < 0 THEN H.Amt ELSE 0 END)
	,Credit = (CASE WHEN J.Value > 0 THEN H.Amt ELSE 0 END)
	,Amt = J.Value * H.Amt
	,Branch_ID =  H.Branch_ID
	,Create_Dt = H.Create_Dt
	,Create_By = H.Create_By
	,Obj_ID = 1
from Patient_Pmt_History H, Payment_Journal J
where H.Journal_ID = J.Journal_ID

union all

select
	 Receipt_ID = 0
	,Patient_ID = A.Patient_ID
	,Payment_Dt = A.Start_Dt
	,Time = A.Start_Tm
	,Description = convert(varchar(200),'Bill on Attendance Claim #' + CONVERT(VARCHAR(100),A.Attendance_ID))
	,Debit = A.Amt_Patient
	,Credit = 0
	,Amt = dbo.fn_patient_bill(a.attendance_id) * -1
	,Branch_ID = A.Current_Branch_ID
	,Create_Dt = A.Create_Dt
	,Create_By = A.Create_By
	,Obj_ID = 2
from Attendance A, Attendance_Status S
where A.Status_ID = S.Status_ID
and S.Has_Value = 1

GO

-- ===== VIEW: dbo.VW_Patient_Cards =====


CREATE VIEW [dbo].[VW_Patient_Cards]
AS
SELECT 
	 Card_ID = C.Card_ID 
	,Patient_ID = C.Patient_ID
	,Card_No = C.Card_No
	,Status = S.Description
	,Pay_Mode = M.Name + ISNULL((SELECT '\' + Name FROM Accreditors WHERE Accreditor_ID = P.Accreditor_ID),'')
	,Issue_Dt = dbo.Format_Date(C.Start_Dt,'DDD DD MMM, YYYY')
	,Expiry_Dt = dbo.Format_Date(C.End_Dt,'DDD DD MMM, YYYY')
	,Days_Left = DBO.FORMAT_QTY(DATEDIFF(DAY, C.START_DT,C.End_Dt))
	,Issue_Branch = B.Name
	,Create_by = C.Create_by
	,Create_Dt = dbo.Format_Date(C.Create_Dt,'DDD DD MMM, YYYY H:mm TT')
FROM Patient_Cards C, Card_Status S, Payment_Modes P,Billing_Modules M, Facility_Branches B
WHERE C.Status_ID = S.Status_ID
AND C.Payment_Mode_ID = P.Payment_Mode_ID
AND C.Origin_Branch_ID = B.Branch_ID
AND P.Billing_Module_ID = M.Billing_Module_ID



GO

-- ===== VIEW: dbo.VW_Patient_Relatives =====

CREATE VIEW [dbo].[VW_Patient_Relatives]
AS
	SELECT 
		 Relative_ID = P.Relative_ID
		,Patient_ID = P.Patient_ID
		,Relationship = R.Description
		,Full_Name = P.First_Name + ISNULL( ' ' + P.Middle_Name + ', ', ', ') + P.Last_Name + (CASE WHEN P.TITLE_ID = 1 THEN '' ELSE ' (' + T.DESCRIPTION + ')' END)
		,Gender = G.Description
		,Age = dbo.Format_Qty(P.AGE)
		,DOB = DBO.FORMAT_DATE(P.Birth_Dt, 'DD MMM, yyyy')
		,Mobile_No = P.Mobile_No
		,Address = P.Address
		,Street = P.Street
		,Province = P.Province
		,State = P.State
		,Photo	  = ISNULL(P.PHOTO, F.Photo)
		,Status	 = S.Description
		,Branch	 = B.Name
	FROM Patient_Relatives P,Relations R, Photo F, Gender G, TITLES T, Relative_Status S,Facility_Branches B
	WHERE P.Relation_ID = R.Relation_ID
	AND P.Gender_ID = G.Gender_ID
	AND P.Title_ID = T.Title_ID
	AND P.Status_ID = S.Status_ID
	AND P.Origin_Branch_ID = B.Branch_ID
	AND F.Photo_ID = 2


GO

-- ===== VIEW: dbo.vw_qsessions =====
CREATE view vw_qsessions
as
		select
			 session_id		= q.session_id
			,Description	=  q.description
			,FlowType		= f.description
			,Period			= (case when q.ending_date is null then convert(varchar(100), 'Active Since ' + dbo.format$(q.start_date,'dd/MMM/yyy hh:mm tt'))
							  else convert(varchar(100), 'Active From ' + dbo.format$(q.start_date,'dd/MMM/yy hh:mm tt')
													+ ' To ' +  dbo.format$(q.ending_date,'dd/MMM/yy hh:mm tt')) end)

			,Members		= (select dbo.format_qty(count(1)) 
								from queues 
								where session_id = q.session_id)

			,Active			= (
							    select dbo.format_qty(count(1))
								 from queues qu, qstatus qs 
								where qu.status_id = qs.status_id
								and qs.is_enabled = 1
								and qu.session_id = q.session_id
								)

			,Completed	    = (
							    select dbo.format_qty(count(1))
								 from queues qu, qstatus qs 
								where qu.status_id = qs.status_id
								and qs.is_enabled = 0
								and qu.session_id = q.session_id
								)
			,Status		    = s.description
			,Color			= c.description
			,flow_id		= q.flow_id
			,is_enabled		= s.is_enabled
			,CreatedBy		= q.created_by + '  ' +  dbo.format$(q.created_on, 'dd/MMM/yy hh:mm tt')
		from qsessions q, qstatus s, qcolors c, qflow f
		where q.status_id = s.status_id
		and s.color_id =  c.color_id
		and q.flow_id = f.flow_id
		and q.branch_id = dbo.My_Branch_ID()

GO

-- ===== VIEW: dbo.VW_Roles =====
CREATE VIEW VW_User_Roles
AS
	SELECT 
		 ID = uid
		,Name
	FROM SYSUSERS
	WHERE issqlrole = 1
	AND uid 
	NOT IN
	(0
	,16385
	,16389
	,16390
	,16391
	,16387
	,16392
	,16393
	,16384
	,16386)
GO

-- ===== VIEW: dbo.VW_Service_List =====
CREATE VIEW VW_Service_List
AS
SELECT 
	 Service_ID = S.Service_ID
	,Code = S.Code
	,Description = S.Description
	,Category_ID = C.Category_ID
	,Category_Desc = C.Description
	,Types_ID = T.Types_ID
	,Types_Desc = T.Description
	,Group_ID = G.Group_ID
	,Group_Desc = G.Name
FROM Service_List S, Service_Category C, Service_Types T, Service_Groups G
WHERE S.Category_ID = C.Category_ID
AND C.Types_ID = T.Types_ID
AND C.Group_ID = G.Group_ID

GO

-- ===== VIEW: dbo.VW_UserRoles =====

CREATE VIEW [dbo].[VW_UserRoles]
AS
SELECT 
	 U.name UserName
	,R.name RoleName
	,User_ID = U.uid
	,Role_ID = R.uid
FROM SYS.database_role_members UR, SYSUSERS U, SYSUSERS R
WHERE U.uid = UR.member_principal_id
AND R.uid = UR.role_principal_id

GO

-- ===== VIEW: dbo.VW_Users =====
CREATE view VW_Users
as
	select 
		 Name			=  u.name
		,Branch_ID		= d.Branch_ID
		,WareHouse_ID	= d.WareHouse_ID
		,Facility_ID	= b.Facility_ID
		,dept_id		= d.dept_id
		,Create_Dt		= u.createdate
		,RoleID			= d.RoleID
	from SYSUSERS u, User_Defaults d, Facility_Branches b
	where u.name = d.SysUser_Name
	and d.Branch_ID = b.Branch_ID
	and u.issqlrole = 0
	and u.HASDBACCESS = 1
	AND uid > 1

	--SELECT 
	--	 Name			=  name
	--	,Branch_ID		= dbo.User_Default(name,'BR')
	--	,WareHouse_ID	= dbo.User_Default(name,'WH')
	--	,Facility_ID	= dbo.User_Default(name,'FC')
	--	,dept_id		= dbo.User_Default(name,'DP')
	--	,Create_Dt		= createdate
	--	 FROM SYSUSERS
	--WHERE issqlrole = 0
	--AND HASDBACCESS = 1
	----AND issqluser = 1
	--AND uid > 1

GO

-- ===== VIEW: dbo.VW_Vital_Episode_Details =====

CREATE VIEW VW_Vital_Episode_Details
AS
SELECT
  Detail_ID = D.Detail_ID
 ,Episode_ID = E.Episode_ID
 ,Vital_ID = D.Vital_ID
 ,Attendance_ID = A.Attendance_ID
 ,Patient_ID	= A.Patient_ID
 ,Name = V.Name
 ,Symbol = V.Symbol
 ,Value_1 = D.Value_1
 ,Value_2 = D.Value_2
 ,Value = CONVERT(VARCHAR(10),D.Value_1) + (CASE V.Has_D WHEN 0 THEN '' ELSE ' / ' + CONVERT(VARCHAR(10),D.Value_2) END)
FROM Attendance_Vital_episode E, Attendance A, Attendance_Vital_Details D, Vital_Signs V
WHERE E.Episode_ID = D.Episode_ID
AND D.Vital_ID = V.Vital_ID
AND E.Attendance_ID = A.Attendance_ID

GO

-- ===== VIEW: dbo.VW_Vitals_History =====


CREATE VIEW [dbo].[VW_Vitals_History]
AS
SELECT
	 Episode_ID = E.Episode_ID
	,Patient_ID = A.Patient_ID
	,Attendance_ID = A.Attendance_ID
	,Create_By	= E.Create_By
	,[Date]	= DBO.Format_DateTime(E.EPISODE_DT, 'ddd DD MMM YYYY')
	,[Time] = DBO.Format_DateTime(E.Episode_Tm, 'hh:mm TT')
	,[Weight] = DBO.Get_Episode_Vital(E.Episode_ID, 1,0)
	,[Height] = DBO.Get_Episode_Vital(E.Episode_ID, 6,0)
	,[Temperature] = DBO.Get_Episode_Vital(E.Episode_ID, 3,0)
	,[Blood_Pressure] = DBO.Get_Episode_Vital(E.Episode_ID, 2,0)
	,[Respiration] = DBO.Get_Episode_Vital(E.Episode_ID, 5,0)
	,[Pulse_Rate] = DBO.Get_Episode_Vital(E.Episode_ID, 4,0)
FROM Attendance_Vital_episode E, Attendance A  
WHERE E.Attendance_ID = A.Attendance_ID



GO

-- ===== VIEW: dbo.VWPatientByID =====

CREATE VIEW VWPatientByID
AS
	SELECT 
		 Patient_ID = P.Patient_ID
		,Folder_No = P.Folder_No
		,Full_Name = P.First_Name + ISNULL( ' ' + P.Middle_Name + ', ', ', ') 
					+ P.Last_Name 
					+ (CASE WHEN P.TITLE_ID = 1 THEN '' ELSE ' (' + T.DESCRIPTION + ')' END)
					+ ' (' + p.location + ')'
		,Gender = G.Description
		--,Age = dbo.Format_Qty(P.AGE)
		,Age = dbo.get_age(p.birth_dt,getdate())
		,DOB = DBO.FORMAT_DATE(P.Birth_Dt, 'DD MMM, yyyy')
		,Mobile_No = P.Mobile_No
		,Photo	  = ISNULL(P.PHOTO, F.Photo)
		,Status	 = isnull( 
		(
			select top 1 
			'NHIS#: ' + Card_No  from Patient_Cards 
			where Payment_Mode_ID = 2 
			and Patient_ID = p.Patient_ID
			order by Card_ID desc
		),S.Description)
		,Branch	 = isnull( 
		(
			select top 1 
			'EXP: ' + dbo.format$(End_Dt,'dd-MMM-yyyy')  
			from Patient_Cards 
			where Payment_Mode_ID = 2 
			and Patient_ID = p.Patient_ID
			order by Card_ID desc
		),B.Name)	
		,Balance = DBO.Format_Money(P.BALANCE,0)
	FROM Patients P, Photo F, Gender G, TITLES T
	,Patient_Status S,Facility_Branches B
	WHERE P.Gender_ID = G.Gender_ID
	AND P.Title_ID = T.Title_ID
	AND P.Status_ID = S.Status_ID
	AND P.Branch_ID = B.Branch_ID
	AND F.Photo_ID = 2

GO

-- ===== VIEW: dbo.VWPatientSearch =====
CREATE view VWPatientSearch
AS
	SELECT 
		 Patient_ID = P.Patient_ID
		,Folder_No = P.Folder_No
		,Full_Name = P.First_Name + ISNULL( ' ' + P.Middle_Name + ', ', ', ') 
					+ P.Last_Name 
					+ (CASE WHEN P.TITLE_ID = 1 THEN '' ELSE ' (' + T.DESCRIPTION + ')' END)
					+ ' (' + p.location + ')'
		,Gender = G.Description
		--,Age = dbo.Format_Qty(P.AGE)
		,Age = dbo.get_age(p.birth_dt,getdate())
		,DOB = DBO.FORMAT_DATE(P.Birth_Dt, 'DD MMM, yyyy')
		,Mobile_No = P.Mobile_No
		,Photo	  = ISNULL(P.PHOTO, F.Photo)
		,Status	 = S.Description
		,Branch	 = B.Name
		,Balance = DBO.Format_Money(P.BALANCE,0)
		,[Location] = p.[location]
	FROM Patients P, Photo F, Gender G, TITLES T, Patient_Status S,Facility_Branches B
	WHERE P.Gender_ID = G.Gender_ID
	AND P.Title_ID = T.Title_ID
	AND P.Status_ID = S.Status_ID
	AND P.Branch_ID = B.Branch_ID
	AND F.Photo_ID = 2

GO

-- ===== VIEW: dbo.VwRAND =====
create view VwRAND
as
select Rnd = RAND()

GO

-- ===== VIEW: mch.ChildPostNatalRecords1View =====

create view mch.ChildPostNatalRecords1View
as
	select
	*
	from mch.ChildPostNatalRecordsView
	where ColumnID = 1

GO

-- ===== VIEW: mch.ChildPostNatalRecords2View =====

create view mch.ChildPostNatalRecords2View
as
	select
	*
	from mch.ChildPostNatalRecordsView
	where ColumnID = 2

GO

-- ===== VIEW: mch.ChildPostNatalRecords3View =====

create view mch.ChildPostNatalRecords3View
as
	select
	*
	from mch.ChildPostNatalRecordsView
	where ColumnID = 3

GO

-- ===== VIEW: mch.ChildPostNatalRecordsView =====

create view mch.ChildPostNatalRecordsView
as
	select
	*,ColumnID = row_number() over (Partition by BookingID order by EnumValue)
	from mch.ChildPostNatalRecordsTable

GO

-- ===== VIEW: mch.HIVExposedBabies1View =====

create view mch.HIVExposedBabies1View
as
select
*
from mch.HIVExposedBabiesView
where ColumnID = 1

GO

-- ===== VIEW: mch.HIVExposedBabies2View =====

create view mch.HIVExposedBabies2View
as
select
*
from mch.HIVExposedBabiesView
where ColumnID = 2

GO

-- ===== VIEW: mch.HIVExposedBabies3View =====

create view mch.HIVExposedBabies3View
as
select
*
from mch.HIVExposedBabiesView
where ColumnID = 3

GO

-- ===== VIEW: mch.HIVExposedBabiesView =====

create view mch.HIVExposedBabiesView
as
select
*,ColumnID = row_number() over (Partition by BookingID order by EnumValue)
from mch.HIVExposedBabiesTable

GO

-- ===== VIEW: mch.InvestigationsLeftView =====

create view mch.InvestigationsLeftView
as
select
*
from mch.InvestigationsView
where Side = 1

GO

-- ===== VIEW: mch.InvestigationsRightView =====

create view mch.InvestigationsRightView
as
select
*
from mch.InvestigationsView
where Side = 2

GO

-- ===== VIEW: mch.InvestigationsView =====

create view mch.InvestigationsView
as
select
  EnumValue = i.EnumValue
 ,BookingID = i.BookingID
 ,Test  =  s.Description
 ,Date		= i.Date
 ,Results	= i.Results
 ,DateCreated = i.DateCreated
 ,UserCreated = i.UserCreated
 ,Side = case when row_number() over (partition by BookingID order by EnumValue) < 10 then 1 else 2 end
from mch.InvestigationsTable i, mch.SupportingTable s
where i.Test = s.Support

GO

-- ===== VIEW: mch.IPTpForMalariaView =====

create view mch.IPTpForMalariaView
as
select
	 t.EnumValue
	,t.BookingID
	,IPTp = s.Description
	,t.DateGiven
	,t.GestAgeWeeks
	,t.DateCreated
	,t.UserCreated
from mch.IPTpForMalariaTable t, mch.SupportingTable s
where t.IPTp = s.Support

GO

-- ===== VIEW: mch.MomFamilyPlaningAfterDeliveryColumn1View =====

create view mch.MomFamilyPlaningAfterDeliveryColumn1View
as
select
*
from mch.MomFamilyPlaningAfterDeliveryView
where ColumnID = 1

GO

-- ===== VIEW: mch.MomFamilyPlaningAfterDeliveryColumn2View =====

create view mch.MomFamilyPlaningAfterDeliveryColumn2View
as
select
*
from mch.MomFamilyPlaningAfterDeliveryView
where ColumnID = 2

GO

-- ===== VIEW: mch.MomFamilyPlaningAfterDeliveryView =====

create view mch.MomFamilyPlaningAfterDeliveryView
as
select
	EnumValue,BookingID,Date,FamPlanCounselYN
	,MethodOfChoice,Remarks,DateCreated,UserCreated
	,ColumnID = row_number() over (Partition by BookingID order by EnumValue)
from mch.MomFamilyPlaningAfterDeliveryTable

GO

-- ===== VIEW: mch.MomInvestigationAfterDelivery1View =====

create view mch.MomInvestigationAfterDelivery1View
as
select
*
from mch.MomInvestigationAfterDeliveryView
where ColumnID = 1

GO

-- ===== VIEW: mch.MomInvestigationAfterDelivery2View =====

create view mch.MomInvestigationAfterDelivery2View
as
select
*
from mch.MomInvestigationAfterDeliveryView
where ColumnID = 2

GO

-- ===== VIEW: mch.MomInvestigationAfterDelivery3View =====

create view mch.MomInvestigationAfterDelivery3View
as
select
*
from mch.MomInvestigationAfterDeliveryView
where ColumnID = 3

GO

-- ===== VIEW: mch.MomInvestigationAfterDelivery4View =====

create view mch.MomInvestigationAfterDelivery4View
as
select
*
from mch.MomInvestigationAfterDeliveryView
where ColumnID = 4

GO

-- ===== VIEW: mch.MomInvestigationAfterDeliveryView =====

create view mch.MomInvestigationAfterDeliveryView
as
select
*,ColumnID = row_number() over (Partition by BookingID order by EnumValue)
from mch.MomInvestigationAfterDeliveryTable

GO

-- ===== VIEW: mch.PatientsView =====
---------------------------------------------------------------- Booking TABLES ---------------------------------------------

create view mch.PatientsView
as
	select
		 PatientID = Patient_ID
		,FolderNo = Folder_No
		,Name = First_Name + ' ' + isnull(Middle_Name + ' ','') + Last_Name
		,Description = p.Folder_No + ' - ' +  p.First_Name + ' ' +  isnull(p.Middle_Name + ' ',' ') + p.Last_Name
		,Caption =  p.First_Name + ' ' +  isnull(p.Middle_Name + ' ',' ') + p.Last_Name + ' (' + p.Folder_No + ')' 
		,Gender = g.Description
		,BirthDate = dbo.FnFormat$(p.Birth_Dt,'dd-MMM-yyyy')
		,Age = p.Age
		,PhoneNo = p.Mobile_No
		,InsuranceNo = (select top 1 Card_No from Patient_Cards where Patient_ID = p.Patient_ID and Payment_Mode_ID = 2)
	from Patients p, Gender g
	where p.Gender_ID = g.Gender_ID
	and p.Patient_ID  > 0
	and p.Gender_ID = 'F'

GO

-- ===== VIEW: mch.PlannedDatesForPNCView =====

create view mch.PlannedDatesForPNCView
as
	select
		 EnumValue			= t.EnumValue
		,BookingID			= t.BookingID
		,PlannedDateType	= s.Description
		,PlannedDate		= t.PlannedDate
		,DateCreated		= t.DateCreated
		,UserCreated		= t.UserCreated
	from mch.PlannedDatesForPNCTable t, mch.SupportingTable s
	where t.PlannedDateType = s.Support

GO

-- ===== VIEW: mch.TetanusDiphImmunizeSchedView =====

create view mch.TetanusDiphImmunizeSchedView
as
select
	 EnumValue = t.EnumValue
	,BookingID = t.BookingID
	,TetanusDiphDose = s.Description
	,DateGiven = t.DateGiven
	,BatchNumber = t.BatchNumber
	,DateCreated = t.DateCreated
	,UserCreated = t.UserCreated
from mch.TetanusDiphImmunizeSchedTable t, mch.SupportingTable s
where t.TetanusDiphDose = s.Support

GO
