-- ===== SQL_INLINE_TABLE_VALUED_FUNCTION: dbo.fn_attendance_item_types =====

CREATE function fn_attendance_item_types
(@attendance_id bigint)
returns table
as
return
(
		select 
			 issue_date			= i.date
			,product_type_id	= t.product_type_id
			,product_id			= t.product_id
			,code				= t.code
			,description		= convert(varchar(200),t.name)
			,dosage				= isnull(i.usage, '---')
			,quantity			= sum(i.qty)
			,unitcost			= sum(i.rate)
			,totalcost			= sum(i.amt)
			,amt_p				= sum((case when i.payer = 'A' then convert(decimal(20,2),0) else i.amt end))
			,amt_a				= sum((case when i.payer = 'P' then convert(decimal(20,2),0) else i.amt end))
			,payer				= i.payer
			,effect				= convert(smallint, -1)
			,list_id			= min(i.detail_log_id)
			,FinancialCategoryID	= c.FinancialCategoryID
			,ItemGuid				= p.Guid
		from attendance				a
			,inventory				i
			,product_packages		p
			,product_types			t
			,products				c
		where a.tran_log_id			= i.tran_log_id
		and i.product_package_id	= p.product_package_id
		and p.product_type_id		= t.product_type_id
		and t.Product_ID			= c.Product_ID
		and a.attendance_id			= @attendance_id
		group by 
		 i.date
		,t.product_type_id
		,t.product_id
		,t.code
		,convert(varchar(200),t.name)
		,isnull(i.usage, '---')
		,i.payer
		,c.FinancialCategoryID
		,p.Guid
)

GO

-- ===== SQL_INLINE_TABLE_VALUED_FUNCTION: dbo.fn_attendance_items =====

CREATE function fn_attendance_items
(@attendance_id bigint)
returns table
as
return
(
	select 
		  id				= row_number() over(order by i.issue_date asc, c.category_id asc, i.product_type_id asc)
		 ,attendance_id		= a.attendance_id
		 ,patient_id		= a.patient_id
		 ,accreditor_id		= a.accreditor_id
		 ,amt				= i.totalcost
		 ,amt_p				= (case when i.payer = 'A' then convert(decimal(20,2),0) else i.totalcost end)
		 ,amt_a				= (case when i.payer = 'P' then convert(decimal(20,2),0) else i.totalcost end)
		 ,payer				= i.payer
		 ,effect			= convert(smallint, -1)
		,issue_date			= i.issue_date
		,product_type_id	= i.product_type_id
		,code				= i.code
		,description		= i.description
		,subcategory_id		= g.subcategory_id
		,subcategory_desc	= g.name
		,category_id		= c.category_id
		,category_desc		= c.name
		,entity_category_id	 =  convert(tinyint, 2)
		,entity_group_id	 =  c.Category_ID
		,[entity_id]		 = i.product_type_id
		,list_id			 = i.list_id
		,FinancialCategoryID = i.FinancialCategoryID
		,ItemGuid			 = i.ItemGuid
	from fn_attendance_item_types(@attendance_id) i
		,products				p
		,product_subcategory	g
		,product_category		c
		,attendance				a
		,attendance_status		s
	where i.product_id		= p.product_id
	and p.subcategory_id	= g.subcategory_id
	and g.category_id		= c.category_id
	and a.status_id			= s.status_id
	and a.attendance_id		= @attendance_id
	and s.has_value			= 1	
)

GO

-- ===== SQL_INLINE_TABLE_VALUED_FUNCTION: dbo.fn_attendance_services =====

CREATE function  fn_attendance_services
(@attendance_id bigint)
returns table
as
return
(
	select
		 id					= v.attendance_service_id
		,attendance_id		= a.attendance_id
		,patient_id			= a.patient_id
		,accreditor_id		= a.accreditor_id
		,charge_principal	= a.charge_principal
		,payer				= v.payer
		,amt				= v.amt
		,amt_p				= (case v.payer when 'P' then v.Amt else  convert(decimal(20,2),0) end)
		,amt_a				= (case v.payer when 'A' then v.Amt else  convert(decimal(20,2),0) end)
		,service_id			= v.service_id
		,service_desc		= l.description
		,category_id		= c.category_id
		,category_desc		= c.description
		,group_id			= g.group_id
		,group_desc			= g.name
		,service_date		= v.service_dt
		,entity_category_id	 =  convert(tinyint, 1)
		,entity_group_id	 = g.group_id
		,[entity_id]		 = l.Service_ID
		,list_id			 = attendance_service_id
		,FinancialCategoryID = l.FinancialCategoryID
		,ItemGuid			 = l.Guid
/*
		 ,payer				= (case when accreditor_id  is null then 'P' else 
								(case when v.service_id in (select 
																service_id 
															from accreditor_service_exempts
															where billing_module_id = a.billing_module_id) 
									then 'P' else 'A' end)
								end)
		 ,amt_p			= (case when accreditor_id  is null then v.amt else 
								(case when v.service_id in (select 
																service_id 
															from accreditor_service_exempts
															where billing_module_id = a.billing_module_id) 
									then v.amt else convert(decimal(20,2),0) end)
								end)

		 ,amt_a				= (case when accreditor_id  is null then convert(decimal(20,2),0) else 
								(case when v.service_id in (select 
																service_id 
															from accreditor_service_exempts
															where billing_module_id = a.billing_module_id) 
									then convert(decimal(20,2),0) else v.amt end)
								end)
*/

	from attendance		a
		,attendance_status	s
		,attendance_service v
		,service_list		l
		,service_category	c
		,service_groups		g
	where a.attendance_id	= v.attendance_id
	and v.service_id		= l.service_id
	and l.category_id		= c.category_id
	and c.group_id			= g.group_id
	and a.status_id			= s.status_id
	and s.has_value			= 1
	and a.attendance_id		= @attendance_id
)

GO

-- ===== SQL_INLINE_TABLE_VALUED_FUNCTION: dbo.FN_Diagnosis_List =====


CREATE FUNCTION [dbo].[FN_Diagnosis_List]
(@TARIFF_CODE_ID SMALLINT, @DATE DATE)
RETURNS TABLE 
AS
RETURN
(
SELECT 
	 Diagnosis_ID = D.Diagnosis_ID
	,GDRG = S.Code
	,ICD = D.Code
	,Diagnosis = D.Name
	,AMT = DBO.Date_Service_Cost(S.Service_ID,@TARIFF_CODE_ID, @DATE)
FROM Diagnosis_List D, Service_List S
WHERE D.Service_ID = S.Service_ID
)



GO

-- ===== SQL_INLINE_TABLE_VALUED_FUNCTION: dbo.fn_inventory =====



CREATE function [dbo].[fn_inventory](@warehouse_id int)
returns table as
return
	(
	/* INVOICE ITEMS */
	select 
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
	and I.WareHouse_ID = @warehouse_id
	--and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = @warehouse_id)
	
	union all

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
	and TD.WareHouse_ID = @warehouse_id
	--and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = @warehouse_id)

	union all

	/* INVOICE Item_Tran_Details_2 */
	select 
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
	and TD.WareHouse_ID = @warehouse_id
	--and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = @warehouse_id)

	union all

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
	and TD.WareHouse_ID = @warehouse_id
	--and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = @warehouse_id)
)

GO

-- ===== SQL_INLINE_TABLE_VALUED_FUNCTION: dbo.fn_inventory_stock =====

-------------- Inventory Stock------------------------------
CREATE function [dbo].[fn_inventory_stock](@warehouse_id int)
returns table
AS
return
	(
		select 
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
		and i.WareHouse_ID = @warehouse_id
		and i.Qty_Left > 0
		--and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = @warehouse_id)
	)

GO

-- ===== SQL_INLINE_TABLE_VALUED_FUNCTION: dbo.fn_Invoice_item_history =====


CREATE function fn_Invoice_item_history
(@invoice_item_id bigint)
returns table
AS
return
(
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
and I.Invoice_Item_ID = @invoice_item_id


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
and I.Invoice_Item_ID = @invoice_item_id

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
and I.Invoice_Item_ID = @invoice_item_id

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
and I.Invoice_Item_ID = @invoice_item_id
)

GO

-- ===== SQL_INLINE_TABLE_VALUED_FUNCTION: dbo.fn_invoice_item_qty =====

create function fn_invoice_item_qty
(@invoice_item_id bigint, @warehouse_id int)
returns table
as
	return
	(
	/* invoice items */
	select 
		 invoice_item_id	= i.invoice_item_id
		,qty				= i.qty * t.value
		,warehouse_id		= i.warehouse_id
	from invoice_items i, invoice v, invoice_status s, item_tran_log l
	,tran_types t,product_packages pp, product_types pt, packages p
	where i.invoice_id = v.invoice_id
	and v.status_id = s.status_id
	and i.product_package_id = pp.product_package_id
	and pp.package_id = p.package_id
	and pp.product_type_id = pt.product_type_id
	and i.tran_log_id = l.tran_log_id
	and l.tran_type_id = t.tran_type_id
	and s.get_value = 1
	and i.invoice_item_id = @invoice_item_id
	and i.WareHouse_ID = @warehouse_id
	and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = @warehouse_id)

	union all

	/* invoice item_tran_details */
	select 
		 invoice_item_id	= i.invoice_item_id
		,qty				= td.qty * t.value * ls.status_value
		,warehouse_id		= td.warehouse_id
	from item_tran_details td, invoice_items i, invoice v, item_tran_log l, tran_status ls
	,item_detail_log dl,tran_types t,product_packages pp, product_types pt, packages p
	where td.invoice_item_id = i.invoice_item_id
	and td.detail_log_id = dl.detail_log_id
	and dl.tran_log_id = l.tran_log_id
	and l.status_id = ls.status_id
	and l.tran_type_id = t.tran_type_id 
	and i.invoice_id = v.invoice_id
	and i.product_package_id = pp.product_package_id
	and pp.package_id = p.package_id
	and pp.product_type_id = pt.product_type_id
	and i.invoice_item_id = @invoice_item_id
	and td.WareHouse_ID = @warehouse_id
	and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = @warehouse_id)
		
	union all

	/* invoice item_tran_details_2 */
	select 
		 invoice_item_id	= i.invoice_item_id
		,qty				= td.qty * t.value * ls.status_value
		,warehouse_id		= td.warehouse_id
	from item_tran_details_2 td, invoice_items i, invoice v, item_tran_log l, tran_status ls
	,item_detail_log dl,tran_types t,product_packages pp, product_types pt, packages p
	where td.invoice_item_id = i.invoice_item_id
	and td.detail_log_id = dl.detail_log_id
	and dl.tran_log_id = l.tran_log_id
	and l.status_id = ls.status_id
	and l.tran_type_id = t.tran_type_id 
	and i.invoice_id = v.invoice_id
	and i.product_package_id = pp.product_package_id
	and pp.package_id = p.package_id
	and pp.product_type_id = pt.product_type_id
	and i.invoice_item_id = @invoice_item_id
	and td.WareHouse_ID = @warehouse_id
	and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = @warehouse_id)

	union all

	/* invoice item_tran_details */
	select 
		 invoice_item_id	= i.invoice_item_id
		,qty				= td.qty * t.value * ls.status_value
		,warehouse_id		= td.warehouse_id
	from item_tran_details_3 td, invoice_items i, invoice v, item_tran_log l, tran_status ls
	,item_detail_log dl,tran_types t,product_packages pp, product_types pt, packages p
	where td.invoice_item_id = i.invoice_item_id
	and td.detail_log_id = dl.detail_log_id
	and dl.tran_log_id = l.tran_log_id
	and l.status_id = ls.status_id
	and l.tran_type_id = t.tran_type_id 
	and i.invoice_id = v.invoice_id
	and i.product_package_id = pp.product_package_id
	and pp.package_id = p.package_id
	and pp.product_type_id = pt.product_type_id
	and i.invoice_item_id = @invoice_item_id
	and td.WareHouse_ID = @warehouse_id
	and i.invoice_item_id not in (select invoice_item_id from used_invoice_items where warehouse_id = @warehouse_id)
)

GO

-- ===== SQL_INLINE_TABLE_VALUED_FUNCTION: dbo.FN_Service_List =====



CREATE FUNCTION [dbo].[FN_Service_List](@TARIFF_CODE_ID SMALLINT = 1, @DATE DATE)
RETURNS TABLE AS
RETURN
	(
		SELECT 
			 Service_ID = S.Service_ID
			,Amt = dbo.Date_Service_Cost(S.Service_ID, @TARIFF_CODE_ID, @DATE)
			,Code = S.Code
			,Description = S.Description
			,Category_ID = C.Category_ID
			,Category_Desc = C.Description
			,Types_ID = T.Types_ID
			,Types_Desc = T.Description
			,Group_ID = G.Group_ID
			,Group_Desc = G.Name
			,Tariff_Code_ID = TC.Tariff_Code_ID
			,Tariff_Desc = TC.Description
		FROM Service_List S, Service_Category C, Service_Types T, Service_Groups G, Tariff_Codes TC
		WHERE S.Category_ID = C.Category_ID
		AND C.Types_ID = T.Types_ID
		AND C.Group_ID = G.Group_ID
		AND TC.Tariff_Code_ID = @TARIFF_CODE_ID
	)
	



GO

-- ===== SQL_INLINE_TABLE_VALUED_FUNCTION: dbo.XmlsplitString =====
CREATE function XmlsplitString(@input Varchar(max), @Splitter VarChar(99)) returns table as
Return
    select Word = Split.a.value('.', 'VARCHAR(max)') , WordLength = len(Split.a.value('.', 'VARCHAR(max)'))
    from
    (select CAST ('<M>' + REPLACE(@input, @Splitter, '</M><M>') + '</M>' AS XML) AS Data 
    ) AS A CROSS APPLY Data.nodes ('/M') AS Split(a);

GO

-- ===== SQL_INLINE_TABLE_VALUED_FUNCTION: mch.fnGetSupportingList =====

create function mch.fnGetSupportingList(@Name sysname)
returns table
as
return
	select
		 EnumValue = s.Support
		,s.Name
		,s.Description
	from mch.SupportingTypeTable t, mch.SupportingTable s
	where t.SupportType = s.SupportType
	and (s.Support = 0 or t.Name = @Name)

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.alert_exist =====
create function alert_exist()
returns bit
as
begin
	declare @result bit
			
	select 
		@result = CONVERT(bit, count(1)) 
	from vw_alerts
	where items > 0

	return @result
end
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Amount_To_Words =====

CREATE FUNCTION Amount_To_Words(@AMT DECIMAL(20,2))
RETURNS VARCHAR(1024)
AS
BEGIN
		DECLARE 
		 @N_Part INT = CONVERT(INT, @AMT)
		,@D_Part INT = DBO.Get_Decimal_Part_2(@AMT)
		,@N_RESULT VARCHAR(524) = ''
		,@D_RESULT VARCHAR(500) = ''
		,@RESULT VARCHAR(1024) = ''

	IF (@N_Part != 0)
	BEGIN
		SELECT @N_RESULT = DBO.Number_To_Words(@N_Part) + ' Ghana Cedis'
	END


	IF (@D_Part != 0)
	BEGIN
		SELECT @D_RESULT = DBO.Number_To_Words(@D_Part) + ' Pesewas'
	END

	IF ((@N_Part != 0) AND (@D_Part != 0))
	BEGIN 
		SELECT @RESULT = @N_RESULT + ', ' + @D_RESULT
	END
	
	IF ((@N_Part != 0) AND (@D_Part = 0))
	BEGIN 
		SELECT @RESULT = @N_RESULT 
	END

	IF ((@N_Part = 0) AND (@D_Part != 0))
	BEGIN 
		SELECT @RESULT = @D_RESULT 
	END
	
	RETURN @RESULT

END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Amt_Discount =====

CREATE function Amt_Discount
(@QTY INT, @UNIT_AMT DECIMAL(20,6), @DISCOUNT DECIMAL(5,3))
RETURNS DECIMAL(20,6)
AS
BEGIN
	DECLARE @RESULT DECIMAL(20,6) = 0
	
	SELECT 
		 @UNIT_AMT = ISNULL(@UNIT_AMT,0)
		,@DISCOUNT = ISNULL(@DISCOUNT,0)
		,@QTY = ISNULL(@QTY,0)
	
	SET @RESULT = (@QTY * @UNIT_AMT) * (@DISCOUNT / 100)

	RETURN @RESULT

END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Amt_Gross =====

CREATE function Amt_Gross
(@QTY INT, @UNIT_AMT DECIMAL(20,6))
RETURNS DECIMAL(20,6)
AS
BEGIN
	DECLARE @RESULT DECIMAL(20,6) = 0
	
	SELECT 
		 @UNIT_AMT = ISNULL(@UNIT_AMT,0)
		,@QTY = ISNULL(@QTY,0)
	
	SET @RESULT = @QTY * @UNIT_AMT

	RETURN @RESULT
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Amt_Net =====

CREATE function Amt_Net
(@QTY INT, @UNIT_AMT DECIMAL(20,6), @DISCOUNT DECIMAL(5,3))
RETURNS DECIMAL(20,6)
AS
BEGIN
	DECLARE @RESULT DECIMAL(20,6) = 0
	
	SELECT 
		 @UNIT_AMT = ISNULL(@UNIT_AMT,0)
		,@DISCOUNT = ISNULL(@DISCOUNT,0)
		,@QTY = ISNULL(@QTY,0)
	
	SET @RESULT = (@QTY * @UNIT_AMT) * ((100 - @DISCOUNT) / 100)

	RETURN @RESULT
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Amt_Tax =====

CREATE FUNCTION Amt_Tax
(@TAX DECIMAL(5,3), @AMT DECIMAL(10,2))
RETURNS DECIMAL(20,2)
AS
BEGIN
	DECLARE @RESULT DECIMAL(20,2) = 0
		
	SET @RESULT = @AMT * (@TAX / 100)

	RETURN @RESULT

END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Branch_Service_Cost =====
CREATE FUNCTION [dbo].[Branch_Service_Cost]
(@BRANCH_ID INT, @SERVICE_ID INT, @TARIFF_CODE_ID SMALLINT, @DATE DATE)
RETURNS DECIMAL(20,2)
AS
BEGIN
DECLARE @RESULT DECIMAL(20,2), @TARIFF_ID BIGINT

	SELECT 
		@TARIFF_ID = MAX(TARIFF_ID) 
	FROM Service_Tariff
	WHERE Branch_ID = 1
	AND Service_ID = @SERVICE_ID
	AND Tariff_Code_ID = @TARIFF_CODE_ID
	AND Effective_Dt <= @DATE

	IF (@TARIFF_ID IS NULL)
	BEGIN
		RETURN 0
	END
	
	SELECT 
		@RESULT = AMT 
	FROM Service_Tariff
	WHERE Tariff_ID = @TARIFF_ID
	
	RETURN @RESULT
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Can_View_Menu_ID =====
CREATE FUNCTION [dbo].[Can_View_Menu_ID]
(@MENU_ID SMALLINT, @NAME SYSNAME)
RETURNS BIT
AS
BEGIN
DECLARE @RESULT BIT = 0

	IF (@NAME = 'SA')
	BEGIN
	RETURN 1
	END

	SELECT 
		@RESULT = CONVERT(BIT, COUNT(1))
	FROM APP_MENU_USERS 
	WHERE MENU_ID = @MENU_ID 
	AND NAME = @NAME

	IF (@RESULT = 1)
	BEGIN
		RETURN 1
	END
	
	SELECT 
		@RESULT = CONVERT(BIT, COUNT(1))
	FROM APP_MENU_USERS A, VW_USERROLES R
	WHERE A.Name = R.ROLENAME
	AND A.MENU_ID = @MENU_ID 
	AND R.USERNAME = @NAME

	RETURN @RESULT

END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.centerdata =====
create function centerdata (@data varchar(10), @space int)
returns varchar(10)
as
begin
	declare 
	 @result varchar(10)
	,@datalength int
	,@paddinglength int
	,@paddingspace  varchar(10) = '          '

	set @data = rtrim(ltrim(@data))
	set @datalength = len(@data)
	set @paddinglength = (@space -  @datalength) / 2

	set @paddingspace = left(@paddingspace, @paddinglength)

	set @result = @paddingspace + @data + @paddingspace

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Column_Exist =====
CREATE FUNCTION Column_Exist
(@TABLE_NAME SYSNAME, @COLUMN_NAME SYSNAME)
RETURNS BIT
AS
BEGIN
	RETURN
		(
			SELECT 
				CONVERT(BIT,COUNT(1)) 
			FROM INFORMATION_SCHEMA.COLUMNS 
			WHERE TABLE_NAME = @TABLE_NAME
			AND  COLUMN_NAME = @COLUMN_NAME
		 )
 END  

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Date_Service_Cost =====

CREATE FUNCTION Date_Service_Cost
(@SERVICE_ID INT, @TARIFF_CODE_ID SMALLINT, @DATE DATE)
RETURNS DECIMAL(20,2)
AS
BEGIN
	DECLARE 
	 @BRANCH_ID INT  = DBO.MY_BRANCH_ID()
	,@RESULT	DECIMAL(20,2)
	
	SELECT @RESULT = DBO.Branch_Service_Cost(@BRANCH_ID,@SERVICE_ID,@TARIFF_CODE_ID , @DATE)
	
	RETURN @RESULT
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.DateOnly =====

CREATE  function [dbo].[DateOnly](@DateTime DateTime)
-- Returns @DateTime at midnight; i.e., it removes the time portion of a DateTime value.
returns datetime
as
    begin
    return dateadd(dd,0, datediff(dd,0,@DateTime))
    end


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Default_Crncy_ID =====

CREATE FUNCTION [dbo].[Default_Crncy_ID]()
RETURNS INT
AS
BEGIN
	DECLARE @RESULT INT = 1
	
	SELECT @RESULT = C.CRNCY_ID
	FROM SETTINGS S, COUNTRYS C
	WHERE S.COUNTRY_ID = C.COUNTRY_ID
	
	RETURN @RESULT
	
END



GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Detail_Product_Cost =====

CREATE FUNCTION  Detail_Product_Cost
(@DETAILS_LOG_ID BIGINT)
RETURNS DECIMAL(20,6)
AS
BEGIN
	RETURN
		(
			SELECT 
				DBO.WareHouse_Product_Cost(DBO.MY_WAREHOUSE_ID(),V.Product_Package_ID, T.Tariff_Code_ID, V.Create_Dt)
			FROM Item_Tran_Log T, VW_Inventory V
			WHERE T.Tran_Log_ID = V.Tran_Log_ID
			AND V.Detail_Log_ID = @DETAILS_LOG_ID
		)

END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_attendance_amt =====

create function fn_attendance_amt
(
	 @attendance_id		bigint
	,@criteria			varchar(50) = ''
	,@sub_criteria		varchar(50) = 'total'
	,@group_id			tinyint		= 1
)
returns decimal(20,2)
as
begin
	declare 
		  @amt				decimal(20,2)
		 ,@charge_principal	bit
		 ,@amt_s			decimal(20,2)
		 ,@amt_d			decimal(20,2) 
		 
	select
		@charge_principal = Charge_Principal
	from Attendance
	where Attendance_ID = @attendance_id

--------------------------------Services---------------------------
	if(@criteria = 'service')
	begin
		if(@sub_criteria = 'patient')
		begin
			select 
				@amt = sum(amt_p)
			from dbo.fn_attendance_services(@attendance_id)
			where (case @group_id when 0 then 0 else group_id end) = @group_id
		end
		
		if(@sub_criteria = 'accreditor')
		begin
				if (@group_id = 0)
				begin
					if (@charge_principal = 0)
					begin
						select 
							@amt = sum(amt_a)
						from dbo.fn_attendance_services(@attendance_id)
					end
					
					if (@charge_principal = 1)
					begin
						select 
							@amt = max(amt_a)
						from dbo.fn_attendance_services(@attendance_id)
					end	
				end
				
				if (@group_id != 0)
				begin
					select 
						@amt = sum(amt_a)
					from dbo.fn_attendance_services(@attendance_id)
					where group_id = @group_id
				end

		end
		
		if(@sub_criteria = 'total')
		begin
				if (@group_id = 0)
				begin
					if (@charge_principal = 0)
					begin
						select 
							@amt = sum(amt)
						from dbo.fn_attendance_services(@attendance_id)
					end
					
					if (@charge_principal = 1)
					begin
						select 
							@amt = max(amt)
						from dbo.fn_attendance_services(@attendance_id)
					end	
				end
				
				if (@group_id != 0)
				begin
					select 
						@amt = sum(amt)
					from dbo.fn_attendance_services(@attendance_id)
					where group_id = @group_id
				end
		end
	end	


------------consumables/non consumables
	if(@criteria = 'product')
	begin
		if(@sub_criteria = 'patient')
		begin
			select 
				@amt = sum(amt_p)
			from dbo.fn_attendance_items(@attendance_id)
		end
		
		if(@sub_criteria = 'accreditor')
		begin
			select 
				@amt = sum(amt_a)
			from dbo.fn_attendance_items(@attendance_id)
		end
		
		if(@sub_criteria = 'total')
		begin
			select 
				@amt = sum(amt)
			from dbo.fn_attendance_items(@attendance_id)
		end

	end


---------------- Services + Consumables/NonConsumables
	if(@criteria = '')					
	begin

		if(@sub_criteria = 'patient')
		begin
			select 
				@amt_s = sum(amt_p)
			from dbo.fn_attendance_services(@attendance_id)
			
			select 
				@amt_d = sum(amt_p)
			from dbo.fn_attendance_items(@attendance_id)
			
			select @amt = isnull(@amt_s,0) + isnull(@amt_d,0)
		end	
		

		if(@sub_criteria = 'accreditor')
		begin
		
			if (@charge_principal = 0)
			begin
				select 
					@amt_s = sum(amt_a)
				from dbo.fn_attendance_services(@attendance_id)
			end
			
			if (@charge_principal = 1)
			begin
				select 
					@amt_s = max(amt_a)
				from dbo.fn_attendance_services(@attendance_id)
			end			

			select 
				@amt_d = sum(amt_a)
			from dbo.fn_attendance_items(@attendance_id)
			
			select @amt = isnull(@amt_s,0) + isnull(@amt_d,0)
		end	

		if(@sub_criteria = 'total')
		begin
		
			if (@charge_principal = 0)
			begin
				select 
					@amt_s = sum(amt)
				from dbo.fn_attendance_services(@attendance_id)
			end
			
			if (@charge_principal = 1)
			begin
				select 
					@amt_s = max(amt)
				from dbo.fn_attendance_services(@attendance_id)
			end			

			select 
				@amt_d = sum(amt)
			from dbo.fn_attendance_items(@attendance_id)
			
			select @amt = isnull(@amt_s,0) + isnull(@amt_d,0)
		end	
	end

	set @amt = ISNULL(@amt,0)
	
	return @amt
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_attendance_charge =====
CREATE function fn_attendance_charge
(
	  @attendance_id  bigint
	 ,@charge_code	  smallint
	 ,@payer		  char(1) = null
)
returns decimal(20,2)
as
begin
	declare 
		  @amt				decimal(20,2)

	select 
		@amt = sum(amt)
	from dbo.fn_attendance_charge_items_ext(@attendance_id, @charge_code, @payer)

	return @amt

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_attendance_charge_dummy =====

create function fn_attendance_charge_dummy
(
	  @attendance_id  bigint
	 ,@charge_code	  smallint
	 ,@payer		  char(1) = null
)
returns decimal(20,2)
as
begin
	declare 
		  @amt				decimal(20,2)
		 ,@charge_principal	bit
		 ,@amt_s			decimal(20,2) = 0
		 ,@amt_d			decimal(20,2) = 0
		 ,@amt_b			decimal(20,2) = 0
		 ,@group_id			smallint	  = 0
		 ,@category_id		tinyint		  = 0
		 ,@level			smallint	  = 0

	select
		@category_id = category_id
		,@level		 = [level]
	from charge_codes
	where charge_code = @charge_code

	select 
		 @charge_principal = (case when @payer = 'A' then t.charge_principal else 0 end)
		,@payer = isnull(@payer, 'B')
	from attendance t 
	where t.attendance_id = @attendance_id

	if (@category_id in (0,3))
	begin
		if (@payer in ('A','P'))
		begin
			select 
				@amt_b = sum((case when payer_type_id = @payer then amt else 0 end))
			from attendance_beds
			where attendance_id = @attendance_id
		end

		if (@payer not in ('A','P'))
		begin
			select 
				@amt_b = sum(amt)
			from attendance_beds
			where attendance_id = @attendance_id
		end
			
		set @amt_b = isnull(@amt_b, 0)
	end


	if (@charge_code = 10)
	begin
			
			if (@charge_principal = 0)
			begin
				select 
					@amt_s = (case @payer
								when 'A' then sum(amt_a) 
								when 'P' then sum(amt_p) 
								else sum(amt) end)
				from dbo.fn_attendance_services(@attendance_id) t
			end

			if (@charge_principal = 1)
			begin
				select 
					@amt_s = (case @payer
								when 'A' then max(amt_a) 
								when 'P' then max(amt_p) 
								else max(amt) end)
				from dbo.fn_attendance_services(@attendance_id) t
			end

			select 
					@amt_d = (case @payer
								when 'A' then sum(amt_a) 
								when 'P' then sum(amt_p) 
								else sum(amt) end)
			from dbo.fn_attendance_items(@attendance_id)

			set @amt = isnull(@amt_s,0) +  isnull(@amt_d,0) + @amt_b

			return @amt
	end

	if (@charge_code = 11)
	begin
			if (@charge_principal = 0)
			begin
				select
					@amt_s = (case @payer
								when 'A' then sum(amt_a) 
								when 'P' then sum(amt_p) 
								else sum(amt) end)
				from dbo.fn_attendance_services(@attendance_id) t
			end

			if (@charge_principal = 1)
			begin
				select 
					@amt_s = (case @payer
								when 'A' then max(amt_a) 
								when 'P' then max(amt_p) 
								else max(amt) end)
				from dbo.fn_attendance_services(@attendance_id) t
			end

			set @amt = isnull(@amt_s,0) +  isnull(@amt_d,0) + @amt_b

			return @amt
	end


	if (@charge_code = 12)
	begin
			select 
					@amt_d = (case @payer
								when 'A' then sum(amt_a) 
								when 'P' then sum(amt_p) 
								else sum(amt) end)
			from dbo.fn_attendance_items(@attendance_id)

			set @amt = isnull(@amt_s,0) +  isnull(@amt_d,0)

			return @amt
	end

	if (@charge_code in (13,14,15,18))
	begin

			select
				@group_id =(case @charge_code 
							when 13 then 4
							when 14 then 2
							when 15 then 3
							when 18 then 5 end)

			if (@charge_principal = 0)
			begin
				select 
					@amt_s = (case @payer
								when 'A' then sum(amt_a) 
								when 'P' then sum(amt_p) 
								else sum(amt) end)
				from dbo.fn_attendance_services(@attendance_id) t
				where t.group_id = @group_id
			end

			if (@charge_principal = 1)
			begin
				select 
					@amt_s = (case @payer
								when 'A' then max(amt_a) 
								when 'P' then max(amt_p) 
								else max(amt) end)
				from dbo.fn_attendance_services(@attendance_id) t
				where t.group_id = @group_id
			end

			set @amt = isnull(@amt_s,0) +  isnull(@amt_d,0)

			return @amt
	end

	if (@charge_code in (16, 17))
	begin
			select
				@group_id =(case @charge_code 
							when 16 then 1
							when 17 then 2 end)

			select 
				@amt_d = (case @payer
							when 'A' then sum(amt_a) 
							when 'P' then sum(amt_p) 
							else sum(amt) end)
			from dbo.fn_attendance_items(@attendance_id) t
			where t.category_id = @group_id

			set @amt = isnull(@amt_s,0) +  isnull(@amt_d,0)

			return @amt
	end

	if (@charge_code = 19)
	begin
		return @amt_b
	end

	return @amt

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_attendance_outcome_desc =====
CREATE function [dbo].[fn_attendance_outcome_desc]
(@attendance_id bigint)
returns varchar(3000)
as
begin
	declare 
		 @outcome_id			smallint
		,@outcome				varchar(300)
		,@transfer_facility_id	int
		,@transfer_facility		varchar(300)
		,@ward_id				int
		,@ward					varchar(300)
		,@result				varchar(3000)
		,@start_dt				varchar(50)
		,@end_dt				varchar(50)

	select 
		 @outcome_id			= a.Outcome_ID
		,@outcome				= o.Description
		,@transfer_facility_id	= f.facility_id
		,@transfer_facility		= f.description
		,@ward_id				= w.ward_id
		,@ward					= w.name
		,@start_dt				= dbo.format$(a.Start_Dt, 'dd/MMM/yyyy')
		,@end_dt				= dbo.format$(a.End_Dt, 'dd/MMM/yyyy')
	from Attendance a, Outcome o, wards w, referral_facility f
	where a.attendance_id = @attendance_id
	and a.Outcome_ID = o.Outcome_ID
	and a.ward_id = w.ward_id
	and a.transfer_facility_id = f.facility_id

	if (@outcome_id = 1)
	begin
		set @result = @outcome + ' On ' + @end_dt
	end

	if (@outcome_id in (2, 3))
	begin
		if (@ward_id = 0)
		begin
			set @result = @outcome + ' In an Unknown Ward Since ' + @start_dt
		end
		if (@ward_id != 0)
		begin
			set @result = @outcome + ' In ' + @ward + ' Since ' + @start_dt
		end
	end


	if (@outcome_id = 4 )
	begin
		if (@transfer_facility_id = 0)
		begin
			set @result = @outcome + ' To an Unknown Destination On ' + @end_dt
		end

		if (@transfer_facility_id != 0)
		begin
			set @result = @outcome + ' To ' + @transfer_facility  + ' On ' + @end_dt
		end

	end
	
	if (@outcome_id > 4 )
	begin
		select @result = Description 
		from outcome where Outcome_ID = @outcome_id
	end

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_attendance_service_amt =====

create function fn_attendance_service_amt
(@attendance_id bigint)
returns decimal(20,2)
as
begin
	declare @charge_principal bit , @amt decimal(20,2), @amt_d decimal(20,2)

	select
		@charge_principal = charge_principal
	from attendance
	where attendance_id = @attendance_id

	if (@charge_principal = 0)
	begin
		select 
			@amt = isnull(sum(amt),0) 
		from attendance_service
		where attendance_id = @attendance_id
	end

	if (@charge_principal = 1)
	begin
		select 
			@amt = isnull(max(amt),0) 
		from attendance_service
		where attendance_id = @attendance_id
		
		select 
			@amt_d = isnull(max(amt),0) 
		from vw_attendance_diagnosis
		where attendance_id = @attendance_id
		
		select @amt = (case when @amt < @amt_d then @amt_d else @amt end)
		
	end
	
	return @amt
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_attendance_vital_sign_last_date =====
create function fn_attendance_vital_sign_last_date
(@attendance_id bigint, @vital_id tinyint)
returns datetime
as
begin
	declare @value_date datetime , @sign_id  numeric(30,0)

	select 
		@sign_id = isnull(max(sign_id),0)
	from attendance_vital_signs vs, attendance_vital_dates vd 
	where vs.date_id = vd.date_id
	and vd.attendance_id = @attendance_id
	and vs.vital_id = @vital_id

	if (@sign_id = 0)
	begin
		return null
	end

	select 
		@value_date = vd.value_date
	from attendance_vital_signs vs, attendance_vital_dates vd 
	where vs.date_id = vd.date_id
	and vs.sign_id = @sign_id

	return @value_date
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_attendance_vital_sign_last_reader =====
CREATE function fn_attendance_vital_sign_last_reader
(@attendance_id bigint, @vital_id tinyint)
returns sysname
as
begin
	declare @created_by sysname , @sign_id  numeric(30,0)

	select 
		@sign_id = isnull(max(sign_id),0)
	from attendance_vital_signs vs, attendance_vital_dates vd 
	where vs.date_id = vd.date_id
	and vd.attendance_id = @attendance_id
	and vs.vital_id = @vital_id

	if (@sign_id = 0)
	begin
		return null
	end

	select 
		@created_by = vs.created_by
	from attendance_vital_signs vs, attendance_vital_dates vd 
	where vs.date_id = vd.date_id
	and vs.sign_id = @sign_id

	return @created_by
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_attendance_vital_sign_last_value =====
CREATE function fn_attendance_vital_sign_last_value
(@attendance_id bigint, @vital_id tinyint)
returns float
as
begin
	declare @value float = 0, @sign_id  numeric(30,0)

	select 
		@sign_id = isnull(max(sign_id),0)
	from attendance_vital_signs vs, attendance_vital_dates vd 
	where vs.date_id = vd.date_id
	and vd.attendance_id = @attendance_id
	and vs.vital_id = @vital_id

	if (@sign_id = 0)
	begin
		return 0
	end

	select 
		@value = vs.value
	from attendance_vital_signs vs, attendance_vital_dates vd 
	where vs.date_id = vd.date_id
	and vs.sign_id = @sign_id

	return @value
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_branch_product_tariff =====

create function fn_branch_product_tariff
(@branch_id int = null, @billing_module_id smallint
,@product_package_id int, @effect_dt date)
returns decimal(20,6)
as
begin
	declare @tariff_id numeric(20), @rate decimal(20,6)

	set @branch_id = isnull(@branch_id, dbo.my_branch_id())

	select 
		@tariff_id = max(tariff_id)
	from branch_product_tariff
	where branch_id = @branch_id
	and billing_module_id = @billing_module_id
	and product_package_id = @product_package_id
	and effect_dt <= @effect_dt

	set @tariff_id = isnull(@tariff_id, 0)

	if (@tariff_id = 0)
	begin
		return 0
	end

	select 
		@rate = rate 
	from branch_product_tariff
	where tariff_id = @tariff_id

	return @rate

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_device_info =====
create function fn_device_info(@info_id int)
returns varchar(8000)
as
begin
	return
		(select 
			value
		from device_info
		where info_id = @info_id)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_diagramobjects =====

	CREATE FUNCTION dbo.fn_diagramobjects() 
	RETURNS int
	WITH EXECUTE AS N'dbo'
	AS
	BEGIN
		declare @id_upgraddiagrams		int
		declare @id_sysdiagrams			int
		declare @id_helpdiagrams		int
		declare @id_helpdiagramdefinition	int
		declare @id_creatediagram	int
		declare @id_renamediagram	int
		declare @id_alterdiagram 	int 
		declare @id_dropdiagram		int
		declare @InstalledObjects	int

		select @InstalledObjects = 0

		select 	@id_upgraddiagrams = object_id(N'dbo.sp_upgraddiagrams'),
			@id_sysdiagrams = object_id(N'dbo.sysdiagrams'),
			@id_helpdiagrams = object_id(N'dbo.sp_helpdiagrams'),
			@id_helpdiagramdefinition = object_id(N'dbo.sp_helpdiagramdefinition'),
			@id_creatediagram = object_id(N'dbo.sp_creatediagram'),
			@id_renamediagram = object_id(N'dbo.sp_renamediagram'),
			@id_alterdiagram = object_id(N'dbo.sp_alterdiagram'), 
			@id_dropdiagram = object_id(N'dbo.sp_dropdiagram')

		if @id_upgraddiagrams is not null
			select @InstalledObjects = @InstalledObjects + 1
		if @id_sysdiagrams is not null
			select @InstalledObjects = @InstalledObjects + 2
		if @id_helpdiagrams is not null
			select @InstalledObjects = @InstalledObjects + 4
		if @id_helpdiagramdefinition is not null
			select @InstalledObjects = @InstalledObjects + 8
		if @id_creatediagram is not null
			select @InstalledObjects = @InstalledObjects + 16
		if @id_renamediagram is not null
			select @InstalledObjects = @InstalledObjects + 32
		if @id_alterdiagram  is not null
			select @InstalledObjects = @InstalledObjects + 64
		if @id_dropdiagram is not null
			select @InstalledObjects = @InstalledObjects + 128
		
		return @InstalledObjects 
	END
	
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_get_attendance_bed_amt =====

create function fn_get_attendance_bed_amt
(@attendance_bed_id numeric(30))
returns decimal(20,2)
as
begin
	declare @amt decimal(20,2)

	select
		@amt = rate * datediff(day,start_date, isnull(ending_date,getdate()))
	from attendance_beds
	where @attendance_bed_id = @attendance_bed_id

	set @amt = isnull(@amt,0)

	return @amt
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_get_attendance_bed_days =====

create function fn_get_attendance_bed_days
(@attendance_bed_id numeric(30))
returns int
as
begin
	declare @days int

	select
		@days =  datediff(day,start_date, isnull(ending_date,getdate()))
	from attendance_beds
	where attendance_bed_id = @attendance_bed_id

	set @days = isnull(@days,0)

	return @days
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_get_max_nhis_ipd_service_id =====
CREATE function fn_get_max_nhis_ipd_service_id
(@attendance_id numeric(30))
returns int as
begin
	declare @service_id int

	select top 1
		@service_id = t.service_id 
	from
	(
		select 
			Service_ID = ats.Service_ID
			,amt = dbo.Branch_Service_Cost(1,sl.service_id, 5, ats.Service_Dt)
		from Attendance_Service ats, Service_List sl
		, Service_Category sc, Service_Groups sg
		where ats.Service_ID = sl.Service_ID
		and sl.Category_ID = sc.Category_ID
		and sc.Group_ID = sg.Group_ID
		and sg.Group_ID in (4,3)
		and ats.payer = 'A'
		and ats.attendance_id = @attendance_id
		union all
		select 
			 Service_ID = sl.service_id
			,amt = dbo.Branch_Service_Cost(1,sl.service_id, 5, atd.Diagnosis_Dt)
		from Attendance_Diagnosis atd, diagnosis_list dl
		, Service_List sl, Service_Category sc, Service_Groups sg
		where atd.Diagnosis_ID = dl.Diagnosis_ID
		and dl.Service_ID = sl.Service_ID
		and sl.Category_ID = sc.Category_ID
		and sc.Group_ID = sg.Group_ID
		and sg.Group_ID in (4,3)
		and atd.Attendance_ID = @attendance_id
		) t
		order by amt desc
	return @service_id
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_get_next_step =====
create function fn_get_next_step
(@step_id int)
returns int
as
begin
	declare @nstep_id int

	select top 1
		@nstep_id = step_id
	from qflow_step_settings
	where step_id = @step_id
	and is_default = 1
	order by setting_id

	if not (@nstep_id is null)
	begin
		return @nstep_id
	end

	select top 1
		@nstep_id = step_id
	from qflow_step_settings
	where step_id = @step_id
	order by setting_id

	return @nstep_id

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_get_patient_alert =====
CREATE function fn_get_patient_alert(@patient_id bigint)
returns varchar(5)
as
begin
	declare 
		 @attendance_id bigint
		,@temp			float
		,@syst			float
		,@dias			float
		,@temp_n		float = 38.99
		,@syst_n		float = 179.99
		,@dias_n		float = 99.99
		,@syst_alert	bit = 0
		,@temp_alert	bit = 0
		,@dias_alert	bit = 0
		,@bp_alert		bit = 0

	select 
		@attendance_id = max(attendance_id)
	from Attendance 
	where patient_id = @patient_id
	and status_id = 2

	if (@attendance_id = null)
	begin
		return ''
	end

	select
		 @temp = isnull(dbo.fn_attendance_vital_sign_last_value(@attendance_id,3),0)
		,@syst = isnull(dbo.fn_attendance_vital_sign_last_value(@attendance_id,7),0)
		,@dias = isnull(dbo.fn_attendance_vital_sign_last_value(@attendance_id,8),0)

	select
		 @temp_alert = (case when @temp > @temp_n then 1 else 0 end)
		,@syst_alert = (case when @syst > @syst_n then 1 else 0 end)
		,@dias_alert = (case when @dias > @dias_n then 1 else 0 end)

	if ((@syst_alert = 1) or (@dias_alert = 1))
	begin
		set @bp_alert = 1
	end

	if((@temp_alert = 1) and (@bp_alert = 1))
	begin
		return 'T/BP'
	end

	if(@bp_alert = 1)
	begin
		return 'BP'
	end

	if(@temp_alert = 1)
	begin
		return 'T'
	end

	return ''

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_get_patient_queue_id =====
create function fn_get_patient_queue_id(@patient_id bigint)
returns numeric(30)
as
begin
	declare 
		 @queue_id		numeric(30)
		,@flag			int = 0
		,@session_id	bigint = dbo.get_session_id()

	select 
		@flag = count(1)
	from queue_patients
	where session_id = @session_id
	and patient_id = @patient_id

	if(@flag = 0)
	begin
		return 0
	end

	select 
		@queue_id = queue_id
	from queue_patients
	where session_id = @session_id
	and patient_id = @patient_id

	return @queue_id
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_get_pos_purchase_receipt =====

create function fn_get_pos_purchase_receipt
(@tran_log_id bigint)
returns bigint
as
begin
	declare @receipt_id bigint
	select 
		@receipt_id = Receipt_ID
	from patient_pmt_history
	where tran_log_id = @tran_log_id

	set @receipt_id = isnull(@receipt_id, 0)

	return @receipt_id
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_get_room_payer_type_id =====

create function fn_get_room_payer_type_id
(@room_id int, @billing_module_id smallint, @date date = null)
returns char(1)
as
begin
	declare 
		 @payer_type_id char(1) = 'P'
		,@max_id bigint

	set @date =  isnull(@date, getdate())

	select 
		@max_id = isnull(max(id),0)
	from room_payers
	where room_id = @room_id
	and billing_module_id = @billing_module_id
	and effective_date <= @date

	if (@max_id = 0)
	begin
		return 'P'
	end

	select 
		@payer_type_id = payer_type_id
	from room_payers
	where id = @max_id

	return @payer_type_id

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_get_room_rate =====

create function fn_get_room_rate
(@room_id int, @billing_module_id smallint, @date date = null)
returns decimal(20,2)
as
begin
	declare @rate decimal(20,2) = 0, @rate_id bigint

	set @date =  isnull(@date, getdate())

	select 
		@rate_id = isnull(max(rate_id),0)
	from room_rates
	where room_id = @room_id
	and billing_module_id = @billing_module_id
	and effective_date <= @date

	if (@rate_id = 0)
	begin
		return 0
	end

	select 
		@rate = rate
	from room_rates
	where rate_id = @rate_id

	return @rate

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_get_rpt_age_group_id =====
create function fn_get_rpt_age_group_id(@age_y int, @age_m int, @age_d int)
returns smallint
as
begin

	if (@age_d = 1)
	begin
		return 1
	end

	if (@age_m = 1)
	begin
		return 2
	end

	if(@age_y between 1 and 4)
	begin
		return 3
	end

	if(@age_y between 5 and 9)
	begin
		return 4
	end

	if(@age_y between 10 and 14)
	begin
		return 5
	end

	if(@age_y between 15 and 17)
	begin
		return 6
	end

	if(@age_y between 18 and 19)
	begin
		return 7
	end

	if(@age_y between 20 and 34)
	begin
		return 8
	end

	if(@age_y between 35 and 49)
	begin
		return 9
	end

	if(@age_y between 50 and 59)
	begin
		return 10
	end

	if(@age_y between 60 and 69)
	begin
		return 11
	end

	return 12
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_get_waiting_time =====

CREATE function fn_get_waiting_time
(@starting_time datetime, @ending_time datetime)
returns varchar(20)
as
begin
	declare
		 @result varchar(20)
		,@hours	 int
		,@shours varchar(10)
		,@mins	 int
		,@smins	 varchar(10)
		,@diff	 int = datediff(minute,@starting_time, @ending_time)


		if (@diff < 0)
		begin
			set @result = 'Invalid'
			return @result
		end

		if (@diff = 0)
		begin
			set @result = 'Non'
			return @result
		end

		if (@diff = 1)
		begin
			set @result = '1 Min'
			return @result
		end

		if (@diff < 60)
		begin
			set @result = convert(varchar(20),@diff) + ' Mins'
			return @result
		end

		if (@diff = 60)
		begin
			set @result = '1 Hr'
			return @result
		end

		select 
			 @hours	= @diff / 60
			,@mins	= @diff % 60

		if(@hours = 1)
		begin
			set @shours = '1 Hr'
		end

		if(@hours > 1)
		begin
			set @shours = convert(varchar(9), @hours) +  ' Hrs'
		end

		if(@mins = 0)
		begin
			set @smins = ''
		end

		if(@mins = 1)
		begin
			set @smins = ' 1 Min'
		end

		if(@mins > 1)
		begin
			set @smins = ' ' + convert(varchar(9), @mins) +  ' Mins'
		end

		set @result =  @shours + @smins

		return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_has_menu_permit =====
CREATE function [dbo].[fn_has_menu_permit](@menu_id int, @system_user sysname = null, @permit sysname = 'View')
returns bit
as
begin
	declare @id int, @result bit = 0

	set @system_user =  isnull(@system_user,system_user)

	if(@system_user = 'SA')
	begin
		return 1
	end	

	select 
		@id =  isnull(max(id),0)
	from App_Menu_Users
	where Menu_ID = @menu_id
	and name = @system_user

	if (@id = 0)
	begin
		return 0
	end

	if (@permit = 'View')
	begin
		return 1
	end

	select
		@result = allow_update
	from App_Menu_Users
	where id = @id

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_batch_calc_amt_left =====

create function fn_inventory_batch_calc_amt_left
(@inventory_item_id bigint, @warehouse_id int = null)
returns decimal(20,2)
as
begin
	declare @result decimal(20,2), @qty  bigint, @rate decimal(20,2)
	set @warehouse_id = isnull(@warehouse_id, dbo.my_warehouse_id())

	select
		 @qty = dbo.fn_inventory_batch_calc_qty_left(@inventory_item_id, @warehouse_id)
		,@rate = dbo.fn_inventory_batch_get_rate(@inventory_item_id, @warehouse_id)

	select @result = @rate * @qty

	set @result = isnull(@result,0)

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_batch_calc_qty_left =====

create function fn_inventory_batch_calc_qty_left
(@inventory_item_id bigint, @warehouse_id int = null)
returns bigint
as
begin
	declare @result bigint
	set @warehouse_id = isnull(@warehouse_id, dbo.my_warehouse_id())

	select
		@result = sum(qty * effect)
	from inventory
	where invoice_item_id = @inventory_item_id
	and warehouse_id = @warehouse_id

	set @result = isnull(@result,0)

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_batch_get_amt_left =====

create function fn_inventory_batch_get_amt_left
(@inventory_item_id bigint, @warehouse_id int = null)
returns decimal(20,2)
as
begin
	declare @result decimal(20,2)
	set @warehouse_id = isnull(@warehouse_id, dbo.my_warehouse_id())

	select
		@result = amt
	from inventory_batch_display
	where invoice_item_id = @inventory_item_id
	and warehouse_id = @warehouse_id

	set @result = isnull(@result,0)

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_batch_get_qty_left =====

--------------functions---------------------

create function fn_inventory_batch_get_qty_left
(@inventory_item_id bigint, @warehouse_id int = null)
returns bigint
as
begin
	declare @result bigint
	set @warehouse_id = isnull(@warehouse_id, dbo.my_warehouse_id())

	select
		@result = qty
	from inventory_batch_display
	where invoice_item_id = @inventory_item_id
	and warehouse_id = @warehouse_id

	set @result = isnull(@result,0)

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_batch_get_rate =====

create function fn_inventory_batch_get_rate
(@inventory_item_id bigint, @warehouse_id int = null)
returns decimal(20,2)
as
begin
	declare @result decimal(20,2)
	set @warehouse_id = isnull(@warehouse_id, dbo.my_warehouse_id())

	select
		@result = rate
	from inventory_batch_display
	where invoice_item_id = @inventory_item_id
	and warehouse_id = @warehouse_id

	set @result = isnull(@result,0)

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_detail_supply_qty =====

CREATE function fn_inventory_detail_supply_qty(@detail_id numeric(30,0))
returns int
as
begin
	declare @result int
			select
				@result =  sum(rs.qty)
			from request_details rd, request_supply rs
			where rd.detail_id = rs.detail_id
			and rd.detail_id = @detail_id

	set @result = isnull(@result, 0 )

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_product_calc_amt_left =====

create function fn_inventory_product_calc_amt_left
(@product_package_id int, @warehouse_id int = null)
returns decimal(20,2)
as
begin
	declare @result decimal(20,2)
	set @warehouse_id = isnull(@warehouse_id, dbo.my_warehouse_id())

	select
		@result = sum(amt)
	from inventory_batch_display
	where product_package_id = @product_package_id
	and warehouse_id = @warehouse_id

	set @result = isnull(@result,0)

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_product_calc_qty_left =====

create function fn_inventory_product_calc_qty_left
(@product_package_id int, @warehouse_id int = null)
returns bigint
as
begin
	declare @result bigint
	set @warehouse_id = isnull(@warehouse_id, dbo.my_warehouse_id())

	select
		@result = sum(qty)
	from inventory_batch_display
	where product_package_id = @product_package_id
	and warehouse_id = @warehouse_id

	set @result = isnull(@result,0)

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_product_category_count =====
CREATE function fn_inventory_product_category_count
(@category_id		int
,@inventory_status	varchar(20) = 'All'
,@warehouse_id		int = null)
returns int
as
begin

	declare @vol int = 0

	select @warehouse_id = isnull(@warehouse_id, dbo.my_warehouse_id())

	if (@inventory_status = 'All')
	begin
		select 
			@vol = count(1)
		from Products p, Product_SubCategory ps, Product_Category pc
		,Product_Types pt, Product_Packages pp, Packages pg
		where p.Product_ID = pt.Product_ID
		and pt.Product_Type_ID = pp.Product_Type_ID
		and p.SubCategory_ID = ps.SubCategory_ID
		and ps.Category_ID = pc.Category_ID
		and pp.Package_ID =  pg.Package_ID
		and pc.Category_ID = @category_id
	end

	if (@inventory_status = 'Finished')
	begin
		select 
			@vol = count(1)
		from Products p, Product_SubCategory ps, Product_Category pc
		,Product_Types pt, Product_Packages pp, Packages pg
		where p.Product_ID = pt.Product_ID
		and pt.Product_Type_ID = pp.Product_Type_ID
		and p.SubCategory_ID = ps.SubCategory_ID
		and ps.Category_ID = pc.Category_ID
		and pp.Package_ID =  pg.Package_ID
		and pc.Category_ID = @category_id
		and pp.Product_Package_ID not in (select pp.product_package_id 
										from inventory_product_display d, Product_Packages pp
										,Product_Types pt, products p, Product_SubCategory ps
										where d.product_package_id = pp.Product_Package_ID
										and pp.Product_Type_ID = pt.Product_Type_ID
										and pt.Product_ID = p.Product_ID
										and p.SubCategory_ID = ps.SubCategory_ID
										and ps.Category_ID = @category_id
										and d.warehouse_id = @warehouse_id
										and d.qty > 0)
	end


	if (@inventory_status = 'Stocked')
	begin
		select 
			@vol = count(1)
		from Products p, Product_SubCategory ps, Product_Category pc
		,Product_Types pt, Product_Packages pp, Packages pg
		where p.Product_ID = pt.Product_ID
		and pt.Product_Type_ID = pp.Product_Type_ID
		and p.SubCategory_ID = ps.SubCategory_ID
		and ps.Category_ID = pc.Category_ID
		and pp.Package_ID =  pg.Package_ID
		and pc.Category_ID = @category_id
		and dbo.fn_inventory_product_get_qty_left(pp.product_package_id,@warehouse_id) > 0
	end

	return @vol
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_product_get_amt_left =====

create function fn_inventory_product_get_amt_left
(@product_package_id int, @warehouse_id int = null)
returns decimal(20,2)
as
begin
	declare @result decimal(20,2)
	set @warehouse_id = isnull(@warehouse_id, dbo.my_warehouse_id())

	select
		@result = amt
	from inventory_product_display
	where product_package_id = @product_package_id
	and warehouse_id = @warehouse_id

	set @result = isnull(@result,0)

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_product_get_qty_left =====

create function fn_inventory_product_get_qty_left
(@product_package_id int, @warehouse_id int = null)
returns bigint
as
begin
	declare @result bigint
	set @warehouse_id = isnull(@warehouse_id, dbo.my_warehouse_id())

	select
		@result = qty
	from inventory_product_display
	where product_package_id = @product_package_id
	and warehouse_id = @warehouse_id

	set @result = isnull(@result,0)

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_request_detail_count =====
create function fn_inventory_request_detail_count(@request_id bigint)
returns int
as
begin
return
	(
		select 
			count(1)
		from  request_details rd
		where rd.request_id = @request_id
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_request_get_viewer_side =====
create function fn_inventory_request_get_viewer_side(@request_id bigint, @warehouse_id int = null)
returns char(3)
as
begin
	declare @side char(3)
	select @warehouse_id = isnull(@warehouse_id, dbo.My_WareHouse_ID())

	select 
		@side = side 
	from fn_inventory_request_get_viewer_sides(@request_id)
	where warehouse_id = @warehouse_id

	set @side = isnull(@side,'Non')

	return @side
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_request_get_viewer_side_id =====
create function fn_inventory_request_get_viewer_side_id(@request_id bigint, @warehouse_id int = null)
returns tinyint
as
begin
	declare @side_id tinyint
	select @warehouse_id = isnull(@warehouse_id, dbo.My_WareHouse_ID())

	select 
		@side_id = side_id 
	from fn_inventory_request_get_viewer_sides(@request_id)
	where warehouse_id = @warehouse_id

	set @side_id = isnull(@side_id,0)

	return @side_id
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_request_permit =====
CREATE function fn_inventory_request_permit
(@request_id bigint, @permit varchar(20) = '')
returns bit
as
begin
	declare 
		  @result		bit = 0
		 ,@v_utype_id	tinyint = dbo.fn_inventory_request_viewer_utype_id(@request_id)
		 ,@status_id	tinyint = 0

	select
		 @status_id = r.status_id
	from requests r
	where r.request_id = @request_id

	set @result = dbo.fn_inventory_request_permit_rule(@status_id, @v_utype_id, @permit)

	return @result

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_request_permit_rule =====
create function fn_inventory_request_permit_rule
(@status_id tinyint, @utype_id tinyint, @permit varchar(20) = 'view')
returns bit
as
begin
	declare 
		 @result bit = 0
		,@flag	 bit = 0

	select 
		@flag = convert(bit, count(1))
	from request_rules
	where utype_id = @utype_id
	and status_id = @status_id

	if(@flag = 0)
	begin
		return 0
	end

	select
		@result = (case @permit 
					when 'view' then allow_view
					when 'update_request' then allow_update_request
					when 'update_supply' then allow_update_supply
					when 'update_status' then allow_update_status
					when 'archive' then allow_archive
					else 0 end)
	from request_rules
	where utype_id = @utype_id
	and status_id = @status_id

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_request_supply_count =====

create function fn_inventory_request_supply_count(@request_id bigint)
returns int
as
begin
return
	(
		select 
			count(1)
		from request_supply rs, request_details rd
		where rs.detail_id = rd.detail_id
		and rd.request_id = @request_id
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_inventory_request_viewer_utype_id =====
CREATE function fn_inventory_request_viewer_utype_id(@request_id bigint)
returns  tinyint
as
begin
	 declare 
		 @result	 tinyint
		,@v_side_id	 tinyint = dbo.fn_inventory_request_get_viewer_side_id(@request_id, default)
		,@r_utype_id tinyint
		,@count		 int
		,@min_log_id numeric(30,0)


	if (@v_side_id = 0)
	begin
		return 0
	end

	select 
		@count = count(1)
	from request_status_log
	where request_id = @request_id
	and created_user = system_user

	if (@count > 0)
	begin
		select
			@min_log_id = min(log_id)
		from request_status_log
		where request_id = @request_id
		and created_user = system_user

		select 
			@result = utype_id
		from request_status_log
		where log_id = @min_log_id

		return @result
	end
	
	select 
		 @r_utype_id = s.required_utype_id
	from requests r, request_status s
	where r.status_id = s.status_id
	and r.request_id =  @request_id

	select
		@result = v_utype_id
	from request_viewer_utype_settings
	where r_utype_id = @r_utype_id
	and v_side_id = @v_side_id

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_invoice_item_stock_qty =====



create function fn_invoice_item_stock_qty
(@Invoice_Item_ID bigint, @warehouse_id int)
returns int
as
begin
	declare @result int
	select
		@result = isnull(sum(qty),0)
	from dbo.fn_Invoice_item_qty(@Invoice_Item_ID, @warehouse_id)
	where WareHouse_ID = @warehouse_id

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_patient_bill =====

create function fn_patient_bill
(@attendance_id bigint)
returns decimal(20,2)
as
begin
	declare 
		 @amt_s decimal(20,2) = 0
		,@amt_d	decimal(20,2) = 0
		,@amt_t	decimal(20,2) = 0
		
	select 
		@amt_s = isnull(SUM(amt_p),0)
	from fn_attendance_services(@attendance_id)

	select 
		@amt_d = isnull(SUM(amt_p),0)
	from fn_attendance_items(@attendance_id)

	set @amt_t = @amt_s + @amt_d
	
	return @amt_t
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_prescription_breakdown =====

create function fn_prescription_breakdown
(@attendance_id bigint)
returns varchar(8000)
as
begin
	declare 
		 @total		 decimal(20,6)
		,@string	 varchar(8000)
		,@line		 varchar(500) = '==============================='
		,@div		varchar(100) = ' '

	declare @data table(id int identity primary key, description varchar(500) not null)
	declare @issued table(id int identity primary key, request_id numeric(30))
	declare @reqissued table(request_id numeric(30) primary key, issued bit not null)

	insert into @issued(request_id)
	select 
		p.request_id
	from fn_bill_drugs_prescribed(@attendance_id) p
	,fn_bill_drugs_given(@attendance_id) g
	where p.product_package_id = g.product_package_id
	and p.effect_dt	= g.effect_dt

	insert into @reqissued(request_id, issued)
	select 
		 request_id
		,issued = convert(bit,(select count(1) from @issued where request_id = p.request_id))
	from fn_bill_drugs_prescribed(@attendance_id) p


	insert into @data(description) 
	select description =  @line

	--insert into @data(description) 
	--select
	--description =  ' Prescribed Drugs'


	insert into @data(description)
	select Description = pt.Name + ' (' + r.dosage + ')'
	from attendance_product_requests r, @reqissued i
		,product_packages pp
		,product_types pt
		,packages p
		,Facility_Branches b
	where r.request_id = i.request_id
	and r.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and r.branch_id = b.Branch_ID
	and r.attendance_id = @attendance_id
	and i.issued = 0

	insert into @data(description) 
	select
	description = @line

	select 
		@string = coalesce(@string + char(13) + char(10), '') + isnull(description, 'n/a')
	from @data

	return @string
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fn_receipt_breakdown =====
CREATE function [dbo].[fn_receipt_breakdown]
(@receipt_id bigint)
returns varchar(8000)
as
begin
	declare 
		 @total		 decimal(20,6)
		,@string	 varchar(8000)
		,@line		 varchar(500) = '==========================================='
		,@div		varchar(100) = ' '

	declare @data table(id int identity primary key, description varchar(500) not null)

	select 
		@total = isnull(sum(amt),0)
	from patient_pmt_history_details
	where receipt_id = @receipt_id

	insert into @data(description) 
	select
	description =  @line

	insert into @data(description) 
	select
	description =  '  Date   ' + @div + '   Amount  '  + @div + ' Description'

	insert into @data(description) 
	select
	description =  @line

	insert into @data(description)
	select 
	--description = dbo.format$(trans_dt,'dd/MM/yyy') + @div + dbo.centerdata(amt,10) + @div + convert(varchar(35),rtrim(ltrim(description)))
	description = dbo.format$(trans_dt,'dd/MM/yyy') + @div + dbo.centerdata(0,10) + @div + convert(varchar(35),rtrim(ltrim(description)))
	from patient_pmt_history_details
	where receipt_id = @receipt_id
	and amt != 0

	insert into @data(description) 
	select
	description = @line

	insert into @data(description) 
	select
	--description =  'Total Cost*** ' + dbo.format#(@total,'#.##') + '  ***'
	description =  'Total Cost*** ' + dbo.format#(0,'#.##') + '  ***'

	insert into @data(description) 
	select
	description = @line

	select 
		@string = coalesce(@string + char(13) + char(10), '') + isnull(description, 'n/a')
	from @data

	return @string
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fnBackGroundImageCount =====
create function fnBackGroundImageCount()
returns int
as
begin
	return (
	select count(1) 
	from BackGroundImageTable)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FNBreakSentence =====

create function FNBreakSentence 
(@Sentence varchar(8000),@Chars int)
returns varchar(8000)
AS
begin
   --Declare variables
   declare 
    @lineoftext varchar(500)
   ,@lastspace int
   ,@charsleft int
   ,@rownumber int
   ,@BreakSentence varchar(8000) = ''


   --Initialise variables
   select 
	@charsleft = len(@sentence)
   ,@rownumber = 0
   ,@Chars = @Chars + 1

   --Loop through the sentence parameter, 26 chars at a time
   while @charsleft > 0
   begin
      --Retrieve the first 26 chars. If the 26th char is a space, we can just take the first 25 chars
      --as our string. If the 26th char is not a space, find the space nearest to the end

      --set @lineoftext = left(@sentence,26)
      set @lineoftext = left(@sentence, @Chars)

      set @lastspace = charindex(' ', reverse(@lineoftext),1)
      set @lineoftext = left(@lineoftext, @Chars - @lastspace)

      --set @sentence = ltrim(substring(@sentence,27-@lastspace,1000))
      set @sentence = ltrim(substring(@sentence,(@Chars + 1)- @lastspace,1000))
      set @charsleft = len(@sentence)   
      set @rownumber = @rownumber + 1

      if @BreakSentence = '' 
	  begin
		set @BreakSentence = @lineoftext
	  end
	  else
	  begin
		set @BreakSentence = @BreakSentence + char(13) + @lineoftext
	  end
   end

   return @BreakSentence
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fnCombineDateTime =====
create function fnCombineDateTime(@Date Date, @Time Time)
returns DateTime 
as
begin
 declare @DateTime DateTime
 set @DateTime = cast(@Date as DateTime) + cast(@Time as DateTime)
  return @DateTime
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnFormat# =====

create function FnFormat#
(@value Decimal(30,10), @Format sysName)
returns varchar(8000)
as
begin
	declare
		 @decs int = 0
		,@result varchar(8000)
		,@Number varchar(50)
		,@hasDecimal bit = 0
		,@id int
		,@IsNegative bit = 0

	if(@value < 0)
	begin
		select @value = abs(@Value), @IsNegative = 1
	end

	declare @tbl table(id int, val char(1))

	;with chars as
	( 
	   select 
			 id = row_number() over(partition by id order by id) 
			,value = substring(Data,Number,1)
	from (select id = 1, Data = @Format) t 
	inner join master.dbo.spt_values on
	 Number between 1 and len(Data)
	 and type='p'
	)

	insert @tbl 
	select * from chars

	select 
		@hasDecimal = convert(bit,count(1)) 
	from @tbl
	where val = '.'

	if (@hasDecimal > 0)
	begin
		select 
			@decs = count(1)
		from @tbl
		where id > (select id from @tbl where val = '.')
		and val = '#'
	end
		

	select
		 @Number = parseName(convert(varchar,convert(Money,@value),1),2) 
				+ (Case @decs when 0 then '' else right(str(@value, 32, @decs) , @decs + 1) end)

		upDate @tbl set val = '~' where val in ('#','.')

		select top 1 
			@id = id
		from @tbl 
		where val = '~'
		order by id asc

		delete from @tbl
		where id <> @id
		and val = '~'
	
	select 
	 @result = coalesce(isNull(@result,''),'') + isNull(val,' ')
	from @tbl

	if(@IsNegative = 1)
	begin
		select @Number = '(' + @Number + ')'
	end

	select @result = replace(@Result,'~',@Number)

	return @result

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnFormat$ =====

create function FnFormat$(@Date DateTime, @FormatMask varchar(50))
returns varchar(50)
as
begin
/* ENCode MASK*/
    
    /*ENCode year */
    set @FormatMask = replace(@FormatMask,'YYYY','[4~]')
    set @FormatMask = replace(@FormatMask,'YYY','[3~]')
    set @FormatMask = replace(@FormatMask,'YY','[2~]')
    set @FormatMask = replace(@FormatMask,'Y','[1~]')

    /*ENCode month */
    set @FormatMask = replace(@FormatMask collate latin1_general_cs_as,'MMMM'collate latin1_general_cs_as,'[4*]')
    set @FormatMask = replace(@FormatMask collate latin1_general_cs_as,'MMM'collate latin1_general_cs_as,'[3*]')
    set @FormatMask = replace(@FormatMask collate latin1_general_cs_as,'MM' collate latin1_general_cs_as,'[2*]')
    set @FormatMask = replace(@FormatMask collate latin1_general_cs_as,'M' collate latin1_general_cs_as,'[1*]')

    /*ENCode DAY */
    set @FormatMask = replace(@FormatMask,'DDDD','[4^]')
    set @FormatMask = replace(@FormatMask,'DDD','[3^]')
    set @FormatMask = replace(@FormatMask,'DD','[2^]')
    set @FormatMask = replace(@FormatMask,'D','[1^]')
  
    /*ENCode 24 hour */
    set @FormatMask = replace(@FormatMask collate latin1_general_cs_as, 'HH' collate latin1_general_cs_as,'[2`]')
    set @FormatMask = replace(@FormatMask collate latin1_general_cs_as, 'H' collate latin1_general_cs_as,'[1`]')

    /*ENCode 12 hour */
    set @FormatMask = replace(@FormatMask collate latin1_general_cs_as, 'hh' collate latin1_general_cs_as,'[2|]')
    set @FormatMask = replace(@FormatMask collate latin1_general_cs_as, 'h' collate latin1_general_cs_as,'[1|]')

    /*ENCode minute */
    set @FormatMask = replace(@FormatMask collate latin1_general_cs_as,'mm' collate latin1_general_cs_as,'[2&]')
    set @FormatMask = replace(@FormatMask collate latin1_general_cs_as,'m' collate latin1_general_cs_as,'[1&]')

    /*ENCode second */
    set @FormatMask = replace(@FormatMask,'SS','[2\]')
    set @FormatMask = replace(@FormatMask,'S','[1\]')

    /*ENCode AM PM */
    set @FormatMask = replace(@FormatMask,'TT','[2#]')
    set @FormatMask = replace(@FormatMask,'T','[1#]')
    

/* DECode MASK */
 
    /*DECode year */
    set @FormatMask = replace(@FormatMask,'[4~]',DateName(year,@Date))
	set @FormatMask = replace(@FormatMask,'[3~]',DateName(year,@Date))
    set @FormatMask = replace(@FormatMask,'[2~]',right(DateName(YY, @Date),2))
	set @FormatMask = replace(@FormatMask,'[1~]',right(DateName(YY, @Date),2))
	
    /*DECode month */
    set @FormatMask = replace(@FormatMask,'[4*]',DateName(month,@Date))
    set @FormatMask = replace(@FormatMask,'[3*]', convert(varchar(3),DateName(month,@Date)))
    set @FormatMask = replace(@FormatMask,'[2*]',right('0'+ convert(varchar,Datepart(MM, @Date)),2))
    set @FormatMask = replace(@FormatMask,'[1*]', convert(varchar,Datepart(MM, @Date)))

    /*DECode DAY */
    set @FormatMask = replace(@FormatMask,'[4^]',DateName(DW,@Date))
    set @FormatMask = replace(@FormatMask,'[3^]',convert(varchar(3),DateName(DW,@Date)))
    set @FormatMask = replace(@FormatMask,'[2^]',right('0'+ convert(varchar,Datepart(DD, @Date)),2))
    set @FormatMask = replace(@FormatMask,'[1^]',convert(varchar,Datepart(DD, @Date)))

    /*DECode 24 hour */
    set @FormatMask = replace(@FormatMask,'[2`]',right('0'+ DateName(hour,@Date),2))
    set @FormatMask = replace(@FormatMask,'[1`]',DateName(hour,@Date))
   
    /*DECode 12 hour */
    set @FormatMask = replace(@FormatMask,'[2|]',right('00' + replace(convert(varchar(2),ltrim(substring(convert(varchar(20), @Date, 22), 10, 5))),':',''),2))
    set @FormatMask = replace(@FormatMask,'[1|]',replace(convert(varchar(2),ltrim(substring(convert(varchar(20), @Date, 22), 10, 5))),':',''))

    /*DECode minute */
    set @FormatMask = replace(@FormatMask,'[2&]',right('00' + DateName(minute,@Date),2))
    set @FormatMask = replace(@FormatMask,'[1&]',DateName(minute,@Date))

    /*DECode second */
    set @FormatMask = replace(@FormatMask,'[2\]',right('00' + DateName(second,@Date),2))
    set @FormatMask = replace(@FormatMask,'[1\]',DateName(second,@Date))
  
    /*DECode AM PM */  
    set @FormatMask = replace(@FormatMask,'[2#]',ltrim(rtrim(right(convert(varchar(20), @Date, 22), 3))))
    set @FormatMask = replace(@FormatMask,'[1#]',convert(char(1),ltrim(rtrim(right(convert(varchar(20), @Date, 22), 3)))))

	return @FormatMask

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetAge =====
CREATE function FnGetAge
(@BirthDate date)
returns varchar(20)
as
begin
	declare 
		 @starting_date date = @BirthDate
		,@ending_date date = convert(date, getdate())
	
	declare
		 @result	varchar(20)
		,@years		int
		,@syears	varchar(10)
		,@months	int
		,@smonths	varchar(10)
		,@diff		int = datediff(month,@starting_date, @ending_date)


		if (@diff < 0)
		begin
			set @result = 'N/A'
			return @result
		end

		if (@diff = 0)
		begin
			set @result = '0 mth'
			return @result
		end

		if (@diff = 1)
		begin
			set @result = '1 mth'
			return @result
		end

		if (@diff < 12)
		begin
			set @result = convert(varchar(20),@diff) + ' mth'
			return @result
		end

		if (@diff = 12)
		begin
			set @result = '1 yr'
			return @result
		end

		select 
			 @years		= @diff / 12
			,@months	= @diff % 12

		if(@years = 1)
		begin
			set @syears = '1 yr'
		end

		if(@years > 1)
		begin
			set @syears = convert(varchar(9), @years) +  ' yrs'
		end

		if(@months = 0)
		begin
			set @smonths = ''
		end

		if(@months = 1)
		begin
			set @smonths = ', 1 mth'
		end

		if(@months > 1)
		begin
			set @smonths = ', ' + convert(varchar(9), @months) +  ' mth'
		end

		set @result =  @syears + @smonths

		return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetCardColorID =====
create function FnGetCardColorID
(@CardID int)
returns tinyint
as
begin
	declare @BillingModuleID int, @StatusID smallint, @ColorID tinyint
	
	select
		 @BillingModuleID = p.Billing_Module_ID
		,@StatusID = c.Status_ID
	from Patient_Cards c, Payment_Modes p
	where c.Payment_Mode_ID = p.Payment_Mode_ID
	and c.Card_ID = @CardID	

	if (@BillingModuleID != 2)
	begin
		return 1
	end

	if (@StatusID = 1)
	begin
		return 3
	end

	return 2

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetDuration =====
CREATE function FnGetDuration
(@Effect date
,@Ending date)
returns varchar(20)
as
begin
	declare
		 @result	varchar(20)
		,@years		int
		,@syears	varchar(10)
		,@months	int
		,@smonths	varchar(10)
		,@diff		int = datediff(month,@Effect, @Ending)


		if (@diff < 0)
		begin
			set @result = 'N/A'
			return @result
		end

		if (@diff = 0)
		begin
			set @result = '0 mth'
			return @result
		end

		if (@diff = 1)
		begin
			set @result = '1 mth'
			return @result
		end

		if (@diff < 12)
		begin
			set @result = convert(varchar(20),@diff) + ' mth'
			return @result
		end

		if (@diff = 12)
		begin
			set @result = '1 yr'
			return @result
		end

		select 
			 @years		= @diff / 12
			,@months	= @diff % 12

		if(@years = 1)
		begin
			set @syears = '1 yr'
		end

		if(@years > 1)
		begin
			set @syears = convert(varchar(9), @years) +  ' yrs'
		end

		if(@months = 0)
		begin
			set @smonths = ''
		end

		if(@months = 1)
		begin
			set @smonths = ', 1mth'
		end

		if(@months > 1)
		begin
			set @smonths = ', ' + convert(varchar(9), @months) +  ' mth'
		end

		set @result =  @syears + @smonths

		return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetMedicalNotes =====
CREATE function FnGetMedicalNotes
(@NoteID bigint)
returns varchar(max)
as
begin
	declare @Counter int, @LogID bigint, @Notes varchar(8000),@Result varchar(max)
	declare @data table(String varchar(8000), ID int identity primary key)
	declare @Logs table(LogID bigint not null primary key)

	insert @Logs(LogID) 
	select LogID from MedicalNotesLogTable
	where NoteID = @NoteID
		
	select 
		@Counter = count(1) 
	from @Logs
	
	if @Counter = 0
	begin
		return ''
	end
	
	while @Counter != 0
	begin
		select top 1 @LogID = LogID from @Logs
		
		insert @data(String)
		select dbo.FnGetMedicalNotesLog(@LogID)
		
		delete from @Logs where LogID = @LogID
		
		select @Counter= count(1) from @Logs 
		
		if(@Counter > 0)
		begin
			insert @data(String) values('')
			insert @data(String) values('')
		end
	end
	
	select 
		 @Result = coalesce(@Result + char(13) + char(10), '') + String
	from @data order by ID
	
	return @Result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetMedicalNotesLog =====

CREATE function FnGetMedicalNotesLog
(@LogID bigint)
returns varchar(8000)
as
begin
	return
	(select
		Result = dbo.FnWriteString(LogUser,LogTime,Notes, c.MaxLineLength)
	from MedicalNotesLogTable n, MedicalNotesCategoryTable c
	where n.CategoryID = c.CategoryID
	and n.LogID = @LogID)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetODQ =====
create function FnGetODQ(@AttendanceID bigint)
returns varchar(8000)
as
begin
	declare @Notes varchar(8000)

	select
		@Notes = coalesce(@Notes + char(13) + char(10), '') + dbo.ProperCase(a.Question + '  ' + a.Answer)
	from AttendanceODQTable a
	where a.AttendanceID = @AttendanceID

	return @Notes
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetRandomNo =====
create function FnGetRandomNo()
returns int 
as
begin
	declare 
		 @Random int
		,@Upper int = 100
		,@Lower int = 999
		
	select @Random = ROUND(((@Upper - @Lower -  1) * Rnd + @Lower),0)
	from VwRAND
	
	return @Random
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetReportString =====

create function FnGetReportString(@AttendanceID bigint, @Criteria sysname)
returns varchar(8000)
as
begin
	declare @Result varchar(8000)
	declare @tbl table(ID int identity primary key, Description nvarchar(500) not null)

	if(@Criteria = 'Diag')
	begin
		insert @tbl(Description)
		select distinct
			Description = d.Name
		from attendance_diagnosis a, Diagnosis_List d
		where a.Diagnosis_ID = d.Diagnosis_ID
		and a.Attendance_ID = @AttendanceID
	end
	
	if(@Criteria = 'DrugPresc')
	begin
		insert @tbl(Description)
		select distinct
			Description = c.Name
		from attendance_product_requests r, Product_Packages p, Product_Types t, products c
		where r.product_package_id = p.Product_Package_ID
		and p.Product_Type_ID = t.Product_Type_ID
		and t.Product_ID = c.Product_ID
		and r.attendance_id = @AttendanceID
	end
	
	if(@Criteria = 'DrugGiven')
	begin
		insert @tbl(Description)
		select distinct
			Description = c.Name
		from attendance_product_requests r, Product_Packages p, Product_Types t, products c
		where r.product_package_id = p.Product_Package_ID
		and p.Product_Type_ID = t.Product_Type_ID
		and t.Product_ID = c.Product_ID
		and r.attendance_id = @AttendanceID
		and r.product_package_id in (select product_package_id from dbo.fn_bill_drugs_given(@AttendanceID))
	end
	
	if(@Criteria = 'LabReq')
	begin
		insert @tbl(Description)
		select distinct
			 Description = s.description
		from attendance_service a, Service_List s, service_groups sg
		, attendance t, Attendance_Status u, Service_Category sc
		where a.service_id = s.Service_ID
		and a.attendance_id = t.Attendance_ID
		and t.Status_ID = u.Status_ID
		and s.Category_ID = sc.Category_ID
		and sc.Group_ID = sg.Group_ID 
		and a.attendance_id = @AttendanceID
		and sg.Group_ID = 2
	end		
	
	select 
	  @Result = coalesce(@Result + ',', '') + Description
	from @tbl
	
	return @Result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetRoosterStaffID =====

create function FnGetRoosterStaffID
(@DepartmentID int, @DateTime datetime)
returns int
as
begin
	declare 
		 @DayID int = datepart(day,@DateTime)
		,@MonthID int = datepart(month,@DateTime)
		,@YearID int = datepart(year,@DateTime)
		,@RoosterID int
		,@StaffID int
		,@ShiftID int
		,@Time time = cast(@DateTime as time)

	select 
		@RoosterID = EnumValue
	from RoosterTable
	where MonthID = @MonthID
	and YearID = @YearID
	and DepartmentID = @DepartmentID

	select @ShiftID = dbo.FnGetRoosterTimeShiftID(@Time)

	;with x as
	(
		  select 
			RoosterInfoID = EnumValue,RoosterID,StaffID, DayID = cast(DayID as int),ShiftID
		  from RoosterInfoTable
		  unpivot (
			ShiftID
			for DayID in 
			([01], [02], [03], [04], [05], [06], [07], [08], [09], [10],
			 [11], [12], [13], [14], [15], [16], [17], [18], [19], [20],
			 [21], [22], [23], [24], [25], [26], [27], [28], [29], [30], [31]
			)
		  ) up
		  where RoosterID = @RoosterID
		  and DayID = @DayID
		  and ShiftID = @ShiftID
	)
	select top 1 @StaffID = StaffID from x

	return @StaffID
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetRoosterStaffLoginID =====

create function FnGetRoosterStaffLoginID
(@DepartmentID int, @DateTime datetime)
returns sysname
as
begin
	declare @LoginID sysname, @StaffID int = dbo.FnGetRoosterStaffID(@DepartmentID, @DateTime)

	select
		@LoginID = LoginID
	from RoosterStaffTable 
	where EnumValue = @StaffID

	return @LoginID
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetRoosterTimeShiftID =====

create function FnGetRoosterTimeShiftID
(@Time time)
returns int
as
begin
	declare  @ShiftID int

	 select
		@ShiftID = ShiftID
	 from RoosterTimeSlotTable
	 where @Time >= EffectTime
	 and @Time <= EndingTime 

	 return @ShiftID
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetServiceResult =====
CREATE function FnGetServiceResult(@attendance_service_id numeric(30))
	returns char(1)
	as
	begin
		declare @Count int
		select 
			@Count = count(1)
		from attendance_service_results
		where attendance_service_id = @attendance_service_id
		and (
				  (result like '%+%') 
				or(result like '%posit%')
				or(result like '%1/80%')
				or(result like '%1/320%')
			   )
			   
		if (@Count > 0)
		begin
			return 'P'
		end
		
		select 
			@Count = count(1)
		from attendance_service_results
		where attendance_service_id = @attendance_service_id
		
		if (@Count > 1)
		begin
			return 'U'
		end
		
		return 'N'
	end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetTopUpServiceAmount =====

create function FnGetTopUpServiceAmount
(@ServiceID int, @TariffCodeID smallint)
returns decimal(20,2)
as
begin
	declare 
		 @Date  date
		,@Amount decimal(20,2) = 0
		,@TopUpServiceID int = dbo.FnGetTopUpServiceID(@ServiceID)
	
	select @Date = [Date] from DateView
	
	if (dbo.FnHasTopUpService(@ServiceID) = 0)
	begin
		return 0
	end
	
	select @Amount = dbo.Date_Service_Cost(@TopUpServiceID,@TariffCodeID,@Date)
	
	return @Amount
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnGetTopUpServiceID =====
CREATE function FnGetTopUpServiceID
(@ServiceID int)
returns int
as
begin
	return
	(select 
		TopUpServiceID
	from AccreditorServiceTopUps 
	where ServiceID = @ServiceID
	and BillingModuleID = 2)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnHasPermit =====
CREATE function FnHasPermit(@MenuDescription sysname, @Permit sysname = 'View')
returns bit
as
begin
	declare @id int, @result bit = 0, @SystemUser sysname = system_user, @MenuID int
	
	if(@SystemUser = 'SA')
	begin
		return 1
	end	

	select
		@MenuID = Menu_ID
	from App_Menu
	where Description = @MenuDescription

	select 
		@id =  isnull(max(id),0)
	from App_Menu_Users
	where Menu_ID = @MenuID
	and name = @SystemUser

	if (@id = 0)
	begin
		return 0
	end

	if (@permit = 'View')
	begin
		return 1
	end

	select
		@result = allow_update
	from App_Menu_Users
	where id = @id

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnHasTopUpService =====
CREATE function FnHasTopUpService
(@ServiceID int)
returns bit
as
begin
	return
	(select 
		convert(bit,count(1))
	from AccreditorServiceTopUps 
	where ServiceID = @ServiceID
	and BillingModuleID = 2)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnIsNumericNull =====

Create function FnIsNumericNull
(@str varchar(max))
returns bit
as
begin
	declare @result bit
	select @str = ltrim(rtrim(@str))
	
	if((len(@str) = 0) or (@str is null))
	begin
		return 1
	end
	
	select @result = IsNumeric(@str)
	
	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnIsServiceExempt =====

create function FnIsServiceExempt
(@ServiceID int, @BillingModuleID smallint)
returns bit
as
begin
	return
	(select 
		convert(bit,count(1))
	from Accreditor_Service_Exempts e
	where e.billing_module_id = @BillingModuleID
	and e.service_id		= @ServiceID)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnPadString =====
CREATE function FnPadString
(@String1 varchar(4000), @String2 varchar(4000),@PadLength int, @Seperator varchar(50))
returns varchar(8000)
as
begin
	declare @Result varchar(8000) = char(9), @Counter int = @PadLength - 1

	while @Counter > 0
	begin
		set @Result = @Result + char(9)
		set @Counter = @Counter - 1
	end

	set @Result = left(@String1 + @Result, @PadLength) + @Seperator + @String2


	return @Result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnPhysicalExam =====
create function FnPhysicalExam
(@AttendanceID bigint)
returns varchar(8000)
as
begin
	declare @Description varchar(8000)
	select
		@Description = coalesce(@Description + char(13) + char(10), '') + (a.Test + ' - ' + a.Result)
	from AttendancePhysicalExamTable a
	where a.AttendanceID = @AttendanceID

	return @Description
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.fnRemoveNonNumericCharacters =====

CREATE Function [fnRemoveNonNumericCharacters](@strText VARCHAR(1000))
RETURNS VARCHAR(1000)
AS
BEGIN
    WHILE PATINDEX('%[^0-9]%', @strText) > 0
    BEGIN
        SET @strText = STUFF(@strText, PATINDEX('%[^0-9]%', @strText), 1, '')
    END
    RETURN @strText
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnValidateMail =====
create function FnValidateMail
(@Value nvarchar(512))
returns bit
as
begin
	return
	(
		select
			(case when
				charindex(' ',ltrim(rtrim(@value))) = 0
				and left(ltrim(@value),1) <> '@'
				and right(rtrim(@value),1) <> '.'
				and left(ltrim(@value),1) <> '-'
				and charindex('.',@value,charindex('@',@value)) - charindex('@',@value) > 2    
				and len(ltrim(rtrim(@value))) - len(replace(ltrim(rtrim(@value)),'@','')) = 1
				and charindex('.',reverse(ltrim(rtrim(@value)))) >= 3
				and (charindex('.@',@value) = 0 and charindex('..',@value) = 0)
				and (charindex('-@',@value) = 0 and charindex('..',@value) = 0)
				and (charindex('_@',@value) = 0 and charindex('..',@value) = 0)
				and isnumeric(substring(@value, 1, 1)) = 0
				and charindex(',', @value) = 0
				and charindex('!', @value) = 0
				and charindex('-.', @value)=0
				and charindex('%', @value)=0
				and charindex('#', @value)=0
				and charindex('$', @value)=0
				and charindex('&', @value)=0
				and charindex('^', @value)=0
				and charindex('''', @value)=0
				and charindex('\', @value)=0
				and charindex('/', @value)=0
				and charindex('*', @value)=0
				and charindex('+', @value)=0
				and charindex('(', @value)=0
				and charindex(')', @value)=0
				and charindex('[', @value)=0
				and charindex(']', @value)=0
				and charindex('{', @value)=0
				and charindex('}', @value)=0
				and charindex('?', @value)=0
				and charindex('<', @value)=0
				and charindex('>', @value)=0
				and charindex('=', @value)=0
				and charindex('~', @value)=0
				and charindex('`', @value)=0 
				and charindex('.', substring(@value, charindex('@', @value)+1, 2))=0
				and charindex('.', substring(@value, charindex('@', @value)-1, 2))=0
				and len(substring(@value, 0, charindex('@', @value)))>1
				and charindex('.', reverse(@value)) > 2
				and charindex('.', reverse(@value)) < 5  
				then 1 else  0 end)
		)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnValidateVerifyCode =====

CREATE function [dbo].[FnValidateVerifyCode]
(@CardID bigint, @VerifyCode nvarchar(50))
returns int
as
begin
	declare
		 @Age				char(1)
		,@BillingModelID	int
		,@EffectDate		date
		,@ExpiryDate		date
		,@Today				date = getdate()
		,@Count				int

	select @Count = count(1) from Patient_Cards where Card_ID = @CardID


	return 0
	
	if (@Count = 0)
	begin
		return 2
	end

	select
		  @Age				= case when datediff(day,p.birth_dt, @Today) <= 90 then 'C' else 'A' end
		 ,@BillingModelID	= b.Billing_Module_ID
		 ,@EffectDate		= c.Start_Dt
		 ,@ExpiryDate		= c.End_Dt
		 ,@VerifyCode		= rtrim(ltrim(@VerifyCode))
	from Patient_Cards c, Patients p
	,Payment_Modes m, Billing_Modules b
	where c.Patient_ID = p.Patient_ID
	and c.Payment_Mode_ID = m.Payment_Mode_ID
	and m.Billing_Module_ID = b.Billing_Module_ID
	and c.Card_ID = @CardID

	if (@BillingModelID = 1)
	begin
		return 0
	end


	select @Count = count(1) from Attendance where Billing_Module_ID = 2 and verify_code = @VerifyCode

	if (@Count != 0)
	begin
		return 5
	end


	if(@EffectDate > @Today)
	begin
		return 3
	end

	if(@Today >= @ExpiryDate )
	begin
		return 4
	end

	set @Count = len(@VerifyCode)

	if(@Count < 5)
	begin
		return 1
	end

	if(dbo.FnIsNumericNull(left(@VerifyCode,5)) = 0)
	begin
		return 1
	end
	
	if(@Age = 'C')
	begin
		if(@Count != 6)
		begin
			return 1
		end

		if(right(@VerifyCode,1) not in ('B','C'))
		begin
			return 1
		end

		return 0
	end

	if(@Count != 5)
	begin
		return 1
	end

	return 0
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnWrapText =====
CREATE function FnWrapText
(
   @TxtN2Wrap		varchar(8000) -- Input text to be wrapped
  ,@nMaxLineLen		int -- # Characters allowed on a line.
)
    returns varchar(8000) -- The result string wrapped.
as 
/*
* This function word wraps a nvarchar string at a given
* length. There can be several word separating characters.
* Space is always added as a separator.
*
* Attribution: loosely based on a wrapping function in 
*              VBScript from ASP101.com
*
* Common Usage:
select dbo.udf_TxtN_Wrap (REPLICATE ('12345 ', 200)
              , 58, N' ', NULL) as [Wrapped Text]
select dbo.udf_TxtN_Wrap ('123457890', 4, N' ', NULL)
               as [Wrapped at 4 with World longer than line]
* © Copyright 2002 Andrew Novick http://www.NovickSoftware.com
* You may use this function in any of your SQL Server databases
* including databases that you sell, so long as they contain 
* other unrelated database objects. You may not publish this 
* UDF either in print or electronically.
****************************************************************/
begin

	declare
	   @Separators		nvarchar(255) = ' ' -- List of characters 
		   -- that separate words @TxtN2Wrap.  Space is 
		   -- assumed to be a separator, even if it's not
		   -- included in this parameter.
	  ,@LineTerminator	nvarchar(255) = char(13) + char(10) -- Char used to start a
				-- new line.  If NULL, NCHAR(10) is used.


	 declare 
		  @sOutput				varchar(8000) -- working var for the result
		 ,@nInputLen			int          -- Length of input
		 ,@nCurPos				int            -- Current Position
		 ,@nCurLineStart		int      -- current line starts
		 ,@nPosOfLastSeparator	int -- Last Separator seen

     -- Save the length of the input
     SET @nInputLen = Len(@TxtN2Wrap)

     -- Start both character pointers at the beginning
     SELECT @nCurPos = 1
          , @nCurLineStart = 1
          , @nPosOfLastSeparator = 0  

     SELECT @sOutput = '' -- empty string, not null

     -- Check the parameters form some of our requirements
     IF @LineTerminator is NULL SET @LineTerminator = NCHAR(10)
                     -- Cannot use this expression as a Default

     IF CHARINDEX (N' ', @Separators) = 0  -- Space is 
         SET @Separators = N' ' + @Separators -- Required

     -- Loop through all characters of the input
     WHILE @nCurPos < @nInputLen BEGIN
 
       -- Make note of the last separator for use later.
        If CHARINDEX(SUBSTRING(@TxtN2Wrap, @nCurPos, 1)
                                , @Separators, 1) > 0 BEGIN
             SET @nPosOfLastSeparator = @nCurPos
        End -- If

        -- Once we have enough for a line, go back to
        -- the last separator we saw and end the line there.
        IF @nCurPos >= @nCurLineStart + @nMaxLineLen - 1 BEGIN

            if @nPosOfLastSeparator = 0 BEGIN
               -- Cases where a word is longer than the line length

               -- Append the new to the result
               Set @sOutput = @sOutput 
                        + SUBSTRING(@TxtN2Wrap, @nCurLineStart, @nMaxLineLen)
                        + @LineTerminator
                SET @nCurLineStart = @nCurLineStart + @nMaxLineLen
                
               END
            ELSE BEGIN
                -- Append this new line to the result
                SET @sOutput = @sOutput 
                        + RTRIM(LTRIM(
                               SUBSTRING(@TxtN2Wrap
                                     , @nCurLineStart
                                     , @nPosOfLastSeparator 
                                       - @nCurLineStart + 1)
                           ))
                        + @LineTerminator

                -- Reset the next line's starting point to the
                -- point used for the last one's end + 1.
                SELECT @nCurLineStart = @nPosOfLastSeparator + 1
                     , @nPosOfLastSeparator = 0 -- Don't have one now.
                
            END 
            
            -- Remove any leading separators from the new line.
            While CHARINDEX(SUBSTRING(@TxtN2Wrap
                                       , @nCurLineStart, 1)
                             , @Separators, 1) > 0 BEGIN 
               SELECT @nCurLineStart = @nCurLineStart + 1
                    , @nCurPos = @nCurLineStart + 1 
            END -- While
        END -- IF

        -- Increment our current position.
        SET @nCurPos = @nCurPos + 1
     END -- While

     -- If the loop ends before we add all the text, add it now.
     SET @sOutput = @sOutput + RTRIM(LTrim(SUBSTRING(@TxtN2Wrap
                                            , @nCurLineStart
                                            , @nInputLen 
                                             - @nCurLineStart+1)
                                      ))

     RETURN @sOutput
End -- Function

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.FnWriteString =====
CREATE function FnWriteString
(@UserName sysname, @Time datetime, @String varchar(8000),@Width int)
returns varchar(8000)
as
begin
	declare 
		 @StrDate sysname = dbo.format$(@Time,'dd-MMM-yy hh:mm tt')
		,@Header sysname
		,@Result varchar(8000)
		,@HeaderLen int
		
		declare @data table(String varchar(8000) null, ID int identity primary key) 
		select @Header = dbo.format$(@Time,'dd-MMM-yy hh:mm tt')  + '     ' + @UserName + ' Wrote:'
		select @HeaderLen = len(@Header)
		insert @data(String) values(@Header)	

		insert @data(String)
		select Underline = replicate('-',@HeaderLen)
		
		--insert @data(String)
		--select Sentence 
		--from dbo.FNSplitSentence(@String,@Width)
		--order by Rows
		
		select 
			 @Result = coalesce(@Result + char(13) + char(10), '') + String
		from @data order by ID

		
		select @Result = @Result + char(13) + char(10) + dbo.FnWrapText(@String,@Width)

		return @Result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Folder_No_From_Patient_ID =====

CREATE FUNCTION Folder_No_From_Patient_ID
(@PATIENT_ID BIGINT)
RETURNS VARCHAR(15)
AS
BEGIN
RETURN
	(
		SELECT ISNULL
		(
		(SELECT Folder_No FROM Patients
		WHERE Patient_ID = @PATIENT_ID)
		,'0')
	)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.format# =====

create function format#
(@value decimal(30,10), @format sysname)
returns varchar(8000)
as
begin
	declare
		 @decs int = 0
		,@result varchar(8000)
		,@number varchar(50)
		,@has_decimal bit = 0
		,@id int

	declare @tbl table(id int, val char(1))

	;with chars as
	( 
	   select 
			 id = row_number() over(partition by id order by id) 
			,value = substring(data,number,1)
	from (select id = 1, data = @format) t 
	inner join master.dbo.spt_values on
	 number between 1 and len(data)
	 and type='p'

	)

	insert into @tbl 
	select * from chars

	select 
		@has_decimal = CONVERT(bit,count(1)) 
	from @tbl
	where val = '.'

	if (@has_decimal > 0)
	begin
		select 
			@decs = count(1)
		from @tbl
		where id > (select id from @tbl where val = '.')
		and val = '#'
	end
		

	select
		 @number = parsename(convert(varchar,convert(money,@value),1),2) 
				+ (case @decs when 0 then '' else right(str(@value, 32, @decs) , @decs + 1) end)

		update @tbl set val = '~' where val in ('#','.')

		select top 1 
			@id = id
		from @tbl 
		where val = '~'
		order by id asc

		delete from @tbl
		where id <> @id
		and val = '~'
		
	select 
	 @result = coalesce(isnull(@result,''),'') + isnull(val,' ')
	from @tbl


	select @result = REPLACE(@Result,'~',@number)

	return @result

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.format$ =====

create function format$ (@DATE DATETIME, @FORMAT_MASK varchar(50))
returns varchar(50)
as
begin
/* ENCODE MASK*/
    
    /*ENCODE YEAR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'YYYY','[4~]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'YYY','[3~]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'YY','[2~]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'Y','[1~]')

    /*ENCODE MONTH */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'MMMM'COLLATE LATIN1_GENERAL_CS_AS,'[4*]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'MMM'COLLATE LATIN1_GENERAL_CS_AS,'[3*]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'MM' COLLATE LATIN1_GENERAL_CS_AS,'[2*]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'M' COLLATE LATIN1_GENERAL_CS_AS,'[1*]')

    /*ENCODE DAY */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'DDDD','[4^]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'DDD','[3^]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'DD','[2^]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'D','[1^]')
  
    /*ENCODE 24 HOUR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS, 'HH' COLLATE LATIN1_GENERAL_CS_AS,'[2`]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS, 'H' COLLATE LATIN1_GENERAL_CS_AS,'[1`]')

    /*ENCODE 12 HOUR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS, 'hh' COLLATE LATIN1_GENERAL_CS_AS,'[2|]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS, 'h' COLLATE LATIN1_GENERAL_CS_AS,'[1|]')

    /*ENCODE MINUTE */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'mm' COLLATE LATIN1_GENERAL_CS_AS,'[2&]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'m' COLLATE LATIN1_GENERAL_CS_AS,'[1&]')

    /*ENCODE SECOND */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'SS','[2\]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'S','[1\]')

    /*ENCODE AM PM */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'TT','[2#]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'T','[1#]')
    

/* DECODE MASK */
 
    /*DECODE YEAR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[4~]',DATENAME(YEAR,@DATE))
	SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[3~]',DATENAME(YEAR,@DATE))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2~]',RIGHT(DATENAME(YY, @DATE),2))
	SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1~]',RIGHT(DATENAME(YY, @DATE),2))
	
    /*DECODE MONTH */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[4*]',DATENAME(MONTH,@DATE))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[3*]', CONVERT(varchar(3),DATENAME(MONTH,@DATE)))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2*]',RIGHT('0'+CONVERT(varchar,DATEPART(MM, @DATE)),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1*]', CONVERT(varchar,DATEPART(MM, @DATE)))

    /*DECODE DAY */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[4^]',DATENAME(DW,@DATE))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[3^]',CONVERT(varchar(3),DATENAME(DW,@DATE)))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2^]',RIGHT('0'+CONVERT(varchar,DATEPART(DD, @DATE)),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1^]',CONVERT(varchar,DATEPART(DD, @DATE)))

    /*DECODE 24 HOUR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2`]',RIGHT('0'+DATENAME(HOUR,@DATE),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1`]',DATENAME(HOUR,@DATE))
   
    /*DECODE 12 HOUR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2|]',RIGHT('00' + REPLACE(CONVERT(varchar(2),LTRIM(SUBSTRING(CONVERT(varchar(20), @DATE, 22), 10, 5))),':',''),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1|]',REPLACE(CONVERT(varchar(2),LTRIM(SUBSTRING(CONVERT(varchar(20), @DATE, 22), 10, 5))),':',''))

    /*DECODE MINUTE */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2&]',RIGHT('00' + DATENAME(MINUTE,@DATE),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1&]',DATENAME(MINUTE,@DATE))

    /*DECODE SECOND */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2\]',RIGHT('00' + DATENAME(SECOND,@DATE),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1\]',DATENAME(SECOND,@DATE))
  
    /*DECODE AM PM */  
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2#]',LTRIM(RTRIM(RIGHT(CONVERT(varchar(20), @DATE, 22), 3))))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1#]',CONVERT(CHAR(1),LTRIM(RTRIM(RIGHT(CONVERT(varchar(20), @DATE, 22), 3)))))

	return @FORMAT_MASK

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Format_Date =====

CREATE FUNCTION [dbo].[Format_Date] (@DATE DATETIME, @FORMAT_MASK VARCHAR(50))
RETURNS VARCHAR(50)
AS

BEGIN

	/* ENCODE */
    
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'YYYY','[4~]')
    
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'YY','[2~]')

    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'MMMM'COLLATE LATIN1_GENERAL_CS_AS,'[4*]')
    
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'MMM'COLLATE LATIN1_GENERAL_CS_AS,'[3*]')

    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'MM' COLLATE LATIN1_GENERAL_CS_AS,'[2*]')
       
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'DDDD','[4^]')

    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'DDD','[3^]')

    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'DD','[2^]')
    
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'HH','[2|]')
    
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'H','[1|]')

    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'mm' COLLATE LATIN1_GENERAL_CS_AS,'[2&]')

    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'TT','[2#]')
    
    
   /*  DECODE */
   
        SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[4~]',DATENAME(YEAR,@DATE))
    	SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2~]', RIGHT(DATENAME(YY, @DATE),2))
		
        SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[4*]',DATENAME(MONTH,@DATE))
        SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[3*]', CONVERT(VARCHAR(3),DATENAME(MONTH,@DATE)))
        SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2*]',RIGHT('0'+CONVERT(VARCHAR,DATEPART(MM, @DATE)),2))

        SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[4^]',DATENAME(DW,@DATE))
        SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[3^]',CONVERT(VARCHAR(3),DATENAME(DW,@DATE)))
        SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2^]',RIGHT('0'+CONVERT(VARCHAR,DATEPART(DD, @DATE)),2))

        SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2|]',DATENAME(HOUR,@DATE))
        SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1|]',RIGHT('00' + REPLACE(CONVERT(VARCHAR(2),LTRIM(SUBSTRING(CONVERT(VARCHAR(20), @DATE, 22), 10, 5))),':',''),2))
        
        SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2&]',RIGHT('00' + DATENAME(MINUTE,@DATE),2))

        SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2#]',LTRIM(RTRIM(RIGHT(CONVERT(VARCHAR(20), @DATE, 22), 3))))

RETURN @FORMAT_MASK

END






GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Format_DateTime =====


CREATE FUNCTION Format_DateTime (@DATE DATETIME, @FORMAT_MASK VARCHAR(50))
RETURNS VARCHAR(50)
AS

BEGIN

/* ENCODE MASK*/
    
    /*ENCODE YEAR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'YYYY','[4~]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'YY','[3~]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'YY','[2~]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'Y','[1~]')

    /*ENCODE MONTH */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'MMMM'COLLATE LATIN1_GENERAL_CS_AS,'[4*]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'MMM'COLLATE LATIN1_GENERAL_CS_AS,'[3*]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'MM' COLLATE LATIN1_GENERAL_CS_AS,'[2*]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'M' COLLATE LATIN1_GENERAL_CS_AS,'[1*]')

    /*ENCODE DAY */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'DDDD','[4^]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'DDD','[3^]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'DD','[2^]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'D','[1^]')
  
    /*ENCODE 24 HOUR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS, 'HH' COLLATE LATIN1_GENERAL_CS_AS,'[2`]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS, 'H' COLLATE LATIN1_GENERAL_CS_AS,'[1`]')

    /*ENCODE 12 HOUR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS, 'hh' COLLATE LATIN1_GENERAL_CS_AS,'[2|]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS, 'h' COLLATE LATIN1_GENERAL_CS_AS,'[1|]')

    /*ENCODE MINUTE */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'mm' COLLATE LATIN1_GENERAL_CS_AS,'[2&]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK COLLATE LATIN1_GENERAL_CS_AS,'m' COLLATE LATIN1_GENERAL_CS_AS,'[1&]')

    /*ENCODE SECOND */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'SS','[2\]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'S','[1\]')

    /*ENCODE AM PM */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'TT','[2#]')
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'T','[1#]')
    

/* DECODE MASK */
 
    /*DECODE YEAR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[4~]',DATENAME(YEAR,@DATE))
	SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[3~]',DATENAME(YEAR,@DATE))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2~]',RIGHT(DATENAME(YY, @DATE),2))
	SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1~]',RIGHT(DATENAME(YY, @DATE),2))
	
    /*DECODE MONTH */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[4*]',DATENAME(MONTH,@DATE))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[3*]', CONVERT(VARCHAR(3),DATENAME(MONTH,@DATE)))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2*]',RIGHT('0'+CONVERT(VARCHAR,DATEPART(MM, @DATE)),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1*]', CONVERT(VARCHAR,DATEPART(MM, @DATE)))

    /*DECODE DAY */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[4^]',DATENAME(DW,@DATE))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[3^]',CONVERT(VARCHAR(3),DATENAME(DW,@DATE)))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2^]',RIGHT('0'+CONVERT(VARCHAR,DATEPART(DD, @DATE)),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1^]',CONVERT(VARCHAR,DATEPART(DD, @DATE)))

    /*DECODE 24 HOUR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2`]',RIGHT('0'+DATENAME(HOUR,@DATE),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1`]',DATENAME(HOUR,@DATE))
   
    /*DECODE 12 HOUR */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2|]',RIGHT('00' + REPLACE(CONVERT(VARCHAR(2),LTRIM(SUBSTRING(CONVERT(VARCHAR(20), @DATE, 22), 10, 5))),':',''),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1|]',REPLACE(CONVERT(VARCHAR(2),LTRIM(SUBSTRING(CONVERT(VARCHAR(20), @DATE, 22), 10, 5))),':',''))

    /*DECODE MINUTE */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2&]',RIGHT('00' + DATENAME(MINUTE,@DATE),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1&]',DATENAME(MINUTE,@DATE))

    /*DECODE SECOND */
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2\]',RIGHT('00' + DATENAME(SECOND,@DATE),2))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1\]',DATENAME(SECOND,@DATE))
  
    /*DECODE AM PM */  
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[2#]',LTRIM(RTRIM(RIGHT(CONVERT(VARCHAR(20), @DATE, 22), 3))))
    SET @FORMAT_MASK = REPLACE(@FORMAT_MASK,'[1#]',CONVERT(CHAR(1),LTRIM(RTRIM(RIGHT(CONVERT(VARCHAR(20), @DATE, 22), 3)))))

RETURN @FORMAT_MASK

END



GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Format_Money =====

CREATE FUNCTION [dbo].[Format_Money](@MONEY MONEY, @CRNCY_ID SMALLINT = 0)
RETURNS NVARCHAR(25)
AS
BEGIN
	DECLARE @RESULT NVARCHAR(25), @SYMBOL VARCHAR(4)
	
	SELECT @SYMBOL = (CASE @CRNCY_ID WHEN 0 THEN '' ELSE (SELECT SYMBOL + ' ' FROM CRNCY  WHERE CRNCY_ID = @CRNCY_ID) END)
	
	SELECT @MONEY = ISNULL(@MONEY,0)
	
	SELECT @MONEY = CONVERT(MONEY, @MONEY)
	
	IF (@MONEY = 0)
	BEGIN
		RETURN  @SYMBOL + '0.00'
	END

	IF (@MONEY > 0)
	BEGIN
		--SELECT @RESULT = @SYMBOL +  CONVERT(VARCHAR, @MONEY,1)
		SELECT @RESULT = @SYMBOL + dbo.format#(@Money,'#.##')
		RETURN @RESULT
	END
	
	IF (@MONEY < 0)
	BEGIN
		SELECT @MONEY = ABS(@MONEY)
		--SELECT @RESULT = '(' + @SYMBOL +   CONVERT(VARCHAR,CONVERT(MONEY,@MONEY),1) + ')'
		SELECT @RESULT = '(' + @SYMBOL +  dbo.format#(@Money,'#.##') + ')'

		RETURN @RESULT
	END

	RETURN @RESULT
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.format_number =====
CREATE function  [dbo].[format_number] 
(@value decimal(24, 7), @numberofdecimals int, @symbol varchar(3)
,@symbol_position char(1) = 'F') 
returns varchar(32) 
as 
begin 
	declare @temp varchar(38)

	if (@numberofdecimals > 0)
	begin
	 
		 if (@symbol_position in ('F','L'))
		 begin
			set @temp = parsename( @symbol + convert(varchar,convert(money,@value),1),2)
			set @temp = @temp + right(str(@value, 32, @numberofdecimals) , @numberofdecimals + 1)
		 end
	 
		 if (@symbol_position in ('B','R'))
		 begin
			set @temp = parsename( @symbol + convert(varchar,convert(money,@value),1),2)
			set @temp = @temp + right(str(@value, 32, @numberofdecimals) , @numberofdecimals + 1)
		 end
	end
	else
	begin
		 if (@symbol_position in ('F','L'))
		 begin
			set @temp = parsename( @symbol + convert(varchar,convert(money,cast(round(@value, 0) as int)),1),2)
		 end

		 if (@symbol_position in ('B','R'))
		 begin
			set @temp = parsename( @symbol + convert(varchar,convert(money,cast(round(@value, 0) as int)),1),2)
		 end
	end
	

	return @temp
end


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Format_Qty =====

CREATE FUNCTION [dbo].[Format_Qty](@ITM BIGINT)
RETURNS VARCHAR(32)
AS
BEGIN
	DECLARE 
		 @RESULT VARCHAR(32)
		,@INI VARCHAR(32)

	SELECT @ITM = ISNULL(@ITM,0)

	IF (@ITM = 0)
	BEGIN
		RETURN '0'
	END

	IF (@ITM > 0)
	BEGIN
		SELECT @INI = CONVERT(VARCHAR,CONVERT(MONEY,@ITM),1)
		SELECT @RESULT = LEFT(@INI, LEN(@INI) - 3)
		RETURN @RESULT
	END

	IF (@ITM < 0)
	BEGIN
		SELECT @ITM = ABS(@ITM)
		SELECT @INI = CONVERT(VARCHAR,CONVERT(MONEY,@ITM),1)
		SELECT @RESULT = '(' +  LEFT(@INI,LEN(@INI) - 3) + ')'
		RETURN @RESULT
	END

	RETURN @RESULT
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Format_TitleCase =====
CREATE FUNCTION Format_TitleCase (@InputString VARCHAR(4000) )
RETURNS VARCHAR(4000)
AS
BEGIN
DECLARE @Index INT
DECLARE @Char CHAR(1)
DECLARE @OutputString VARCHAR(255)
SET @OutputString = LOWER(@InputString)
SET @Index = 2
SET @OutputString =
STUFF(@OutputString, 1, 1,UPPER(SUBSTRING(@InputString,1,1)))
WHILE @Index <= LEN(@InputString)
BEGIN
SET @Char = SUBSTRING(@InputString, @Index, 1)
IF @Char IN (' ', ';', ':', '!', '?', ',', '.', '_', '-', '/', '&','''','(')
IF @Index + 1 <= LEN(@InputString)
BEGIN
IF @Char != ''''
OR
UPPER(SUBSTRING(@InputString, @Index + 1, 1)) != 'S'
SET @OutputString =
STUFF(@OutputString, @Index + 1, 1,UPPER(SUBSTRING(@InputString, @Index + 1, 1)))
END
SET @Index = @Index + 1
END
RETURN ISNULL(@OutputString,'')
END 
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.format2# =====
create function format2#
(@value decimal(30,10), @format sysname)
returns varchar(8000)
as
begin
	declare
		 @decs int = 0
		,@result varchar(8000)
		,@number varchar(50)
		,@has_decimal bit = 0
		,@id int


	if(@value = 0)
	begin
		return ''
	end
	
	declare @tbl table(id int, val char(1))

	;with chars as
	( 
	   select 
			 id = row_number() over(partition by id order by id) 
			,value = substring(data,number,1)
	from (select id = 1, data = @format) t 
	inner join master.dbo.spt_values on
	 number between 1 and len(data)
	 and type='p'

	)

	insert into @tbl 
	select * from chars

	select 
		@has_decimal = CONVERT(bit,count(1)) 
	from @tbl
	where val = '.'

	if (@has_decimal > 0)
	begin
		select 
			@decs = count(1)
		from @tbl
		where id > (select id from @tbl where val = '.')
		and val = '#'
	end
		

	select
		 @number = parsename(convert(varchar,convert(money,@value),1),2) 
				+ (case @decs when 0 then '' else right(str(@value, 32, @decs) , @decs + 1) end)

		update @tbl set val = '~' where val in ('#','.')

		select top 1 
			@id = id
		from @tbl 
		where val = '~'
		order by id asc

		delete from @tbl
		where id <> @id
		and val = '~'
		
	select 
	 @result = coalesce(isnull(@result,''),'') + isnull(val,' ')
	from @tbl


	select @result = REPLACE(@Result,'~',@number)

	return @result

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.GenAutoDupFolderNo =====
create function GenAutoDupFolderNo()
returns varchar(15)
as
begin
	declare 
		 @FolderNo varchar(15)
		,@Flag		int = 1
		
		while @Flag != 0
		begin
			set @FolderNo = 'D' + dbo.format$(getdate(),'ss') + CONVERT(char(3),dbo.FnGetRandomNo())
			select 
				@Flag = COUNT(1)
			from Patients
			where Folder_No = @FolderNo
		end
	
	return @FolderNo
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_age =====
CREATE function [dbo].[get_age]
(@starting_date date, @ending_date date)
returns varchar(20)
as
begin
	declare
		 @result	varchar(20)
		,@years		int
		,@syears	varchar(10)
		,@months	int
		,@smonths	varchar(10)
		,@diff		int = datediff(month,@starting_date, @ending_date)


		if (@diff < 0)
		begin
			set @result = 'N/A'
			return @result
		end

		if (@diff = 0)
		begin
			set @result = '0mth'
			return @result
		end

		if (@diff = 1)
		begin
			set @result = '1mth'
			return @result
		end

		if (@diff < 12)
		begin
			set @result = convert(varchar(20),@diff) + ' mth'
			return @result
		end

		if (@diff = 12)
		begin
			set @result = '1yr'
			return @result
		end

		select 
			 @years		= @diff / 12
			,@months	= @diff % 12

		if(@years = 1)
		begin
			set @syears = '1yr'
		end

		if(@years > 1)
		begin
			set @syears = convert(varchar(9), @years) +  'yrs'
		end

		if(@months = 0)
		begin
			set @smonths = ''
		end

		if(@months = 1)
		begin
			set @smonths = ',1mth'
		end

		if(@months > 1)
		begin
			set @smonths = ', ' + convert(varchar(9), @months) +  'mth'
		end

		set @result =  @syears + @smonths

		return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_Attendance_Allow_Update_Status =====
CREATE FUNCTION Get_Attendance_Allow_Update_Status
(@ATTENDANCE_ID BIGINT)
RETURNS BIT
AS
BEGIN
DECLARE @Allow_Update_Status BIT

	SELECT
		@Allow_Update_Status = S.ALLOW_UPDATE
	FROM ATTENDANCE A, ATTENDANCE_STATUS S
	WHERE A.STATUS_ID = S.STATUS_ID
	AND A.ATTENDANCE_ID = @ATTENDANCE_ID
	
	RETURN @Allow_Update_Status
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_Attendance_Date_Limit =====
CREATE FUNCTION Get_Attendance_Date_Limit
(@ATTENDANCE_ID BIGINT,@MIN_MAX CHAR(3))
RETURNS DATE
AS
BEGIN

	DECLARE @DATE_LIMIT DATE
	
	SELECT 
		@DATE_LIMIT = (CASE @MIN_MAX WHEN 'MIN'THEN START_DT WHEN 'MAX' THEN END_DT END)  
	FROM ATTENDANCE 
	WHERE ATTENDANCE_ID = @ATTENDANCE_ID
	
	RETURN @DATE_LIMIT
	
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_attendance_item_payer =====
create function get_attendance_item_payer
(@attendance_id bigint, @product_type_id int)
returns char(1)
as
begin
	declare @payer char(1)

	select top 1
		@payer = payer
	from dbo.fn_attendance_items(@attendance_id)
	where product_type_id = @product_type_id

	return @payer
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_attendance_last_bmi =====
CREATE function get_attendance_last_bmi
(@attendance_id bigint)
returns float
as
begin
	declare @result float, @weight float, @height float

	select
		  @weight = dbo.fn_attendance_vital_sign_last_value(@attendance_id, 1)
		 ,@height = dbo.fn_attendance_vital_sign_last_value(@attendance_id, 6)

	if(@weight = 0)
	begin
		return 0
	end

	if (@height = 0)
	begin
		return 0
	end

	set @height = power(@height/100, 2)

	set @result = @weight / @height

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_attendance_last_bmi_reading =====
CREATE function get_attendance_last_bmi_reading
(@attendance_id bigint)
returns varchar(50)
as
begin
	declare 
	  @reading float = dbo.get_attendance_last_bmi(@attendance_id)
	 ,@symbol varchar(10) = 'Kg/m2'
	 ,@result varchar(50)

	if (@reading = 0)
	begin
		set @result = 'N/A'
		return @result
	end

	set @result = convert(varchar(20), @reading) + ' ' + @symbol

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_attendance_last_bp =====

create function get_attendance_last_bp
(@attendance_id bigint)
returns varchar(50)
as
begin
	declare 
		 @systolic			float		= dbo.fn_attendance_vital_sign_last_value(@attendance_id, 7)
		,@diastolic			float		= dbo.fn_attendance_vital_sign_last_value(@attendance_id, 8)
		,@result			varchar(50)
		,@symbol			varchar(10) = 'mmHg'

	set @result = convert(varchar(20), @systolic) + ' / ' + convert(varchar(20), @diastolic) + ' ' + @symbol

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_attendance_last_vital_reading =====
CREATE function get_attendance_last_vital_reading
(@attendance_id bigint, @vital_id tinyint)
returns varchar(50)
as
begin
	declare 
	 @reading float = dbo.fn_attendance_vital_sign_last_value(@attendance_id, @vital_id)
	 ,@symbol varchar(10) = dbo.get_vital_symbol(@vital_id)
	,@result varchar(50)

	if (@reading = 0)
	begin
		set @result = 'Non'
		return @result
	end

	set @result = convert(varchar(20), @reading) + ' ' + @symbol

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_attendance_next_page_no =====

create function get_attendance_next_page_no
(@attendance_id bigint)
returns int
as
begin
	declare 
		 @page_no	int = 0
		,@count		int = 0

		select
			@count = count(1)
		from Attendance_Images
		where Attendance_ID = @attendance_id

	if (@count = 0)
	begin
		return 1
	end
	
		select 
			@page_no = max(page_no)
		from Attendance_Images
		where Attendance_ID = @attendance_id

	select @page_no =  @page_no + 1
	
	return @page_no
		
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_attendance_service_payer =====

create function get_attendance_service_payer
(@attendance_service_id bigint)
returns char(1)
as
begin
	declare 
		 @accreditor_id			int
		,@billing_module_id		smallint
		,@service_dt			date
		,@exempt_id				bigint
		,@service_id			int
		,@check					int
		,@result				char(1)

	select 
		 @accreditor_id		= a.Accreditor_ID
		,@billing_module_id = a.Billing_Module_ID
		,@service_dt		= s.Service_Dt
		,@service_id		= s.Service_ID
	from Attendance a, Attendance_Service s
	where a.Attendance_ID = s.Attendance_ID
	and s.Attendance_Service_ID = @attendance_service_id

	if (@accreditor_id  is null)
	begin
		return 'P'
	end

	select 
		@check = count(1)
	from Accreditor_Service_Exempts e
	where e.billing_module_id = @billing_module_id
	and e.service_id		= @service_id

	if (@check  = 0)
	begin
		return 'A'
	end

	select 
		@exempt_id = MAX(exempt_id)
	from Accreditor_Service_Exempts e
	where e.billing_module_id	= @billing_module_id
	and e.service_id			= @service_id
	and e.effect_date			<= @service_dt

	select
		@result = (case s.switch when 1 then 'P' else 'A' end)
	from Accreditor_Service_Exempts e
	, accreditor_service_exempts_status s
	where e.status_id = s.status_id
	and e.exempt_id = @exempt_id

	return @result

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_dbname =====
create function get_dbname()
returns sysname
as
begin
	declare @result sysname
	select @result = DB_NAME()
	return @result
end
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_Decimal_Part =====
CREATE FUNCTION Get_Decimal_Part (@DECIMAL_VALUE DECIMAL(20,3))
RETURNS INT
AS
BEGIN
RETURN
(
SELECT PARSENAME(@DECIMAL_VALUE,1)
)
END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_Decimal_Part_2 =====
CREATE FUNCTION [dbo].[Get_Decimal_Part_2] (@DECIMAL_VALUE DECIMAL(20,2))
RETURNS INT
AS
BEGIN
RETURN
(
SELECT PARSENAME(@DECIMAL_VALUE,1)
)
END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_dept_id =====
create function get_dept_id(@user sysname = null)
returns int
as
begin
	declare @dept_id int

	set @user = isnull(@user, system_user)
	
		select
			@dept_id = dept_id
		from User_Defaults
		where SysUser_Name = @user

	return @dept_id
	
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_Episode_Vital =====
CREATE FUNCTION Get_Episode_Vital
(@EPISODE_ID BIGINT, @VITAL_ID TINYINT, @ADD_SYMBOL BIT = 1)
RETURNS VARCHAR(50)
AS
BEGIN
	DECLARE 
	 @RESULT VARCHAR(50)
	--,@CHG_FRQ BIT 
	,@HAS_D BIT
	,@PATIENT_ID BIGINT
	,@LAST_DETAIL_ID BIGINT
	
	SELECT 
		@RESULT = VALUE + (CASE @ADD_SYMBOL WHEN 0 THEN '' ELSE ' ' + SYMBOL END)
	FROM VW_Vital_Episode_Details
	WHERE Episode_ID = @EPISODE_ID
	AND Vital_ID = @VITAL_ID
	
	IF (@RESULT IS NOT NULL)
	BEGIN
	 RETURN @RESULT
	END
	
	SELECT 
		@PATIENT_ID = Patient_ID
	FROM Attendance_Vital_Episode E, Attendance A
	WHERE E.Attendance_ID = A.Attendance_ID
	AND E.Episode_ID = @EPISODE_ID
	
	SELECT 
		@LAST_DETAIL_ID = MAX(DETAIL_ID)
	FROM VW_Vital_Episode_Details
	WHERE Patient_ID = @PATIENT_ID
	AND Vital_ID = @VITAL_ID
	
	IF (@LAST_DETAIL_ID IS NOT NULL)
	BEGIN
	
		SELECT 
			@RESULT = VALUE + (CASE @ADD_SYMBOL WHEN 0 THEN '' ELSE ' ' + SYMBOL END)
		FROM VW_Vital_Episode_Details
		WHERE Detail_ID = @LAST_DETAIL_ID
		
		RETURN @RESULT

	END
	
	SELECT 
		 --@CHG_FRQ = CHG_FRQ
		@HAS_D = HAS_D  
	FROM Vital_Signs
	WHERE Vital_ID = @VITAL_ID
	

		SELECT 
			@RESULT = (CASE @HAS_D WHEN 1 THEN '0/0 ' ELSE '0 ' END) + (CASE @ADD_SYMBOL WHEN 0 THEN '' ELSE ' ' + SYMBOL END)
		FROM Vital_Signs
		WHERE Vital_ID = @VITAL_ID
		
		RETURN @RESULT
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_folder_no =====
CREATE function [dbo].[get_folder_no](@folder_no varchar(20))
returns varchar(25)
as
begin
	declare @char char(1), @count int, @last_folder numeric(20)
	--, @year char(3) = '/' + dbo.format$(getdate(),'YY')

	select @char = convert(char(1), @folder_no)

	if (@char != '.')
	begin
		return @folder_no
	end

	select
		 @last_folder = folder_no
	from last_folder_no

	set @folder_no = convert(varchar(15), @last_folder)

	select 
		@count = count(1)
	from Patients
	where folder_no = @folder_no

	if(@count = 0 )
	begin
		return @folder_no
	end

	while @count > 0
	begin
		set @last_folder = @last_folder + 1
		set @folder_no = convert(varchar(15), @last_folder)

		select @count = count(1) from Patients 	where folder_no = @folder_no

	end

	return @folder_no
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_Invoice_Item_Name =====
CREATE FUNCTION Get_Invoice_Item_Name
(@INVOICE_ITEM_ID BIGINT)
RETURNS VARCHAR(300)
AS
BEGIN
	RETURN

	(
		SELECT 
			CONVERT(VARCHAR(300),'S/N:' + I.Part_No + '  ' + PT.Name + '  Issue Size:' + P.Description)
		FROM Invoice_Items I, Product_Packages PP, Product_Types PT, Packages P
		WHERE I.Product_Package_ID = PP.Product_Package_ID
		AND PP.Product_Type_ID = PT.Product_Type_ID
		AND PP.Package_ID = P.Package_ID
		AND I.Invoice_Item_ID = @INVOICE_ITEM_ID
	)
END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_Menu_Arg_ID =====

CREATE FUNCTION [dbo].[Get_Menu_Arg_ID]
(@MENU_ID INT)
RETURNS INT
AS
BEGIN
	DECLARE @RESULT_ID INT = 0
	
	SELECT 
		@RESULT_ID = ARG_ID 
	FROM APP_MENU 
	WHERE MENU_ID = @MENU_ID
	
	RETURN @RESULT_ID
END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_Menu_Form_Name =====

CREATE FUNCTION Get_Menu_Form_Name
(@MENU_ID INT)
RETURNS VARCHAR(100)
AS
BEGIN
	DECLARE @FORM_NAME VARCHAR(100)
	
	SELECT 
		@FORM_NAME = F.NAME 
	FROM APP_MENU M, APP_FORMS F
	WHERE M.FORM_ID = F.FORM_ID
	AND MENU_ID = @MENU_ID
	
	RETURN @FORM_NAME
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_my_picked_patient_id =====

create function get_my_picked_patient_id()
returns int
as
begin
	declare @patient_id	numeric(30)
	
	select
		@patient_id = q.patient_id
	from queue_patients q
	where q.queue_id = dbo.get_my_picked_queue_id()

	set @patient_id = isnull(@patient_id, 0)

	return @patient_id
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_my_picked_queue_id =====
create function get_my_picked_queue_id()
returns numeric(30)
as
begin
	declare 
		 @dept_id		int		=  dbo.get_dept_id(default)
		,@session_id	bigint	= dbo.get_session_id()
		,@queue_id		numeric(30)

		select top 1
			@queue_id =  q.queue_id
		from queue_patients q
		where q.session_id = @session_id
		and q.dept_id = @dept_id
		and q.status_id = 2
		and q.action_by = system_user
		order by q.priority_id asc, q.history_id asc

		set @queue_id = isnull(@queue_id, 0)

		return @queue_id
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_My_WareHouse_Name =====
CREATE FUNCTION Get_My_WareHouse_Name()
RETURNS VARCHAR(100)
AS
BEGIN
	RETURN
	(
	SELECT Name FROM WareHouses WHERE WareHouse_ID = dbo.My_WareHouse_ID()
	)
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_Patient_Bal =====
CREATE FUNCTION Get_Patient_Bal
(
	 @PATIENT_ID BIGINT
	,@BEGIN_DT DATE
	,@END_DT DATE
	,@CRITERIA VARCHAR(20)
)
RETURNS DECIMAL(20,2)
AS
BEGIN
	DECLARE @BAL DECIMAL(20,2) = 0

	IF (@CRITERIA = 'OPEN_BAL')
	BEGIN
		SELECT 
			@BAL = sum(Credit) - sum(Debit) 
		FROM CashPostingTable
		WHERE PatientID = @PATIENT_ID
		AND PostingDate < @BEGIN_DT
	END

	IF (@CRITERIA = 'CLOSE_BAL')
	BEGIN
		SELECT 
			@BAL = sum(Credit) - sum(Debit) 
		FROM CashPostingTable
		WHERE PatientID = @PATIENT_ID
		AND PostingDate <= @END_DT
	END

	IF (@CRITERIA = 'CUR_BAL')
	BEGIN
		SELECT 
			@BAL = Balance
		FROM PatientAccountTable
		WHERE PatientID = @PATIENT_ID
	END


	RETURN @BAL
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_Patient_Bal_old =====
create FUNCTION Get_Patient_Bal_old
(
	 @PATIENT_ID BIGINT
	,@BEGIN_DT DATE
	,@END_DT DATE
	,@CRITERIA VARCHAR(20)
)
RETURNS DECIMAL(20,2)
AS
BEGIN
DECLARE @BAL DECIMAL(20,2) = 0

IF (@CRITERIA = 'OPEN_BAL')
BEGIN
	SELECT 
		@BAL = ISNULL(SUM(AMT),0) 
	FROM VW_Patient_Amt
	WHERE Patient_ID = @PATIENT_ID
	AND Payment_Dt < @BEGIN_DT
END

IF (@CRITERIA = 'CLOSE_BAL')
BEGIN
	SELECT 
		@BAL = ISNULL(SUM(AMT),0) 
	FROM VW_Patient_Amt
	WHERE Patient_ID = @PATIENT_ID
	AND Payment_Dt <= @END_DT
END

IF (@CRITERIA = 'CUR_BAL')
BEGIN
	SELECT 
		@BAL = ISNULL(SUM(AMT),0) 
	FROM VW_Patient_Amt
	WHERE Patient_ID = @PATIENT_ID
END


RETURN @BAL
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_period =====

create function get_period
(@starting_date date, @ending_date date)
returns varchar(50)
as
begin
	declare
		 @result	varchar(50)
		,@days		int
		,@sdays		varchar(10)
		,@weeks		int
		,@sweeks	varchar(10)
		,@diff		int = datediff(day,@starting_date, @ending_date)


		if (@diff < 0)
		begin
			set @result = 'Invalid'
			return @result
		end

		if (@diff = 0)
		begin
			set @result = 'Today'
			return @result
		end

		if (@diff = 1)
		begin
			set @result = '1 Day'
			return @result
		end

		if ((@diff > 1) and (@diff < 7))
		begin
			set @result = convert(varchar(20),@diff) + ' Days'
			return @result
		end

		if ((@diff > 6) and (@diff < 32))
		begin
			select
				 @weeks	= @diff / 7
				,@days	= @diff % 7


			if(@weeks = 1)
			begin
				set @sweeks = '1 Week'
			end

			if(@weeks > 1)
			begin
				set @sweeks = convert(varchar(9), @weeks) +  ' Weeks'
			end

			if(@days = 0)
			begin
				set @sdays = ''
			end

			if(@days = 1)
			begin
				set @sdays = ',1 Day'
			end

			if(@days > 1)
			begin
				set @sdays = ', ' + convert(varchar(9), @days) +  ' Days'
			end

			set @result =  @sweeks + @sdays

			return @result
		end
	
		set @result = dbo.get_age(@starting_date, @ending_date)

		return @result

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_Product_Package_Name =====
CREATE FUNCTION Get_Product_Package_Name
(@PRODUCT_PACKAGE_ID INT)
RETURNS VARCHAR(200)
AS
BEGIN
	RETURN
	(
		SELECT 
			'(' + P.Description + ') ' + PT.Code + ' ' + PT.Name
		FROM Product_Packages PP, Product_Types PT, Packages P
		WHERE PP.Product_Type_ID = PT.Product_Type_ID
		AND PP.Package_ID = P.Package_ID
		AND PP.Product_Package_ID = @PRODUCT_PACKAGE_ID
	)
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_product_payer =====
create function get_product_payer
(@attendance_id bigint , @product_type_id	int)
returns char(1)
as
begin
	declare 
		 @accreditor_id			int
		,@billing_module_id		smallint
		,@service_dt			date
		,@exempt_id				bigint
		,@check					int
		,@result				char(1)

	select 
		 @accreditor_id		= a.Accreditor_ID
		,@billing_module_id = a.Billing_Module_ID
		,@service_dt		= a.Start_Dt
	from Attendance a
	where a.Attendance_ID = @attendance_id

	if (@accreditor_id  is null)
	begin
		return 'P'
	end

	select 
		@check = count(1)
	from accreditor_product_exempts e
	where e.billing_module_id = @billing_module_id
	and e.Product_Type_ID = @product_type_id
	and e.Begin_Dt		<= @service_dt

	if (@check  = 0)
	begin
		return 'A'
	end

	return 'P'

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_queues_last_act_date =====
create function get_queues_last_act_date
(@queue_id numeric(30))
returns datetime
as
begin
	declare @result datetime, @log_id numeric(38)

	select 
		 @log_id = max(log_id)
	from queue_log
	where queue_id = @queue_id
	and (u_status_id = 1
	or u_dept_id = 1
	or u_step_id = 1)

	select
		@result = log_date
	from queue_log
	where log_id = @log_id

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_reportcommandtext =====

create function get_reportcommandtext
(@report_id int)
returns sysname
as
begin
	return
	(
	select 
		isnull(commandtext,'')
	from reports
	where report_id = @report_id
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_service_payer =====

CREATE function [dbo].[get_service_payer]
(@attendance_id bigint ,@service_id	int)
returns char(1)
as
begin
	declare 
		 @accreditor_id			int
		,@billing_module_id		smallint
		,@service_dt			date
		,@exempt_id				bigint
		,@check					int
		,@result				char(1)

	select 
		 @accreditor_id		= a.Accreditor_ID
		,@billing_module_id = a.Billing_Module_ID
		,@service_dt		= a.Start_Dt
	from Attendance a
	where a.Attendance_ID = @attendance_id

	if (@accreditor_id  is null)
	begin
		return 'P'
	end

	select 
		@check = count(1)
	from Accreditor_Service_Exempts e
	where e.billing_module_id = @billing_module_id
	and e.service_id		= @service_id

	if (@check  = 0)
	begin
		return 'A'
	end

	select 
		@exempt_id = MAX(exempt_id)
	from Accreditor_Service_Exempts e
	where e.billing_module_id	= @billing_module_id
	and e.service_id			= @service_id
	and e.effect_date			<= @service_dt

	select
		@result = (case s.switch when 1 then 'P' else 'A' end)
	from Accreditor_Service_Exempts e
	, accreditor_service_exempts_status s
	where e.status_id = s.status_id
	and e.exempt_id = @exempt_id

	select @result = isnull(@result,'P')
	return @result

end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_session_id =====
create function get_session_id()
returns bigint as
begin
	declare @session_id bigint

		select top 1
			@session_id = q.session_id
		from qsessions q, qstatus s
		where q.status_id = s.status_id
		and s.is_enabled = 1
		and q.branch_id = dbo.my_branch_id()

	return @session_id
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Get_User_Name =====
CREATE FUNCTION Get_User_Name()
RETURNS SYSNAME
AS
BEGIN
RETURN
(
SELECT SUSER_SNAME()
)
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.get_vital_symbol =====
CREATE function get_vital_symbol
(@vital_id tinyint)
returns varchar(10)
as
begin
	declare @symbol varchar(10)

	select 
		@symbol = symbol 
	from vital_signs
	where vital_id = @vital_id

	set @symbol = isnull(@symbol, '')
	return @symbol
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.GET_WareHouse_Name =====
CREATE FUNCTION GET_WareHouse_Name
(@WAREHOUSE_ID INT)
RETURNS VARCHAR(100)
AS
BEGIN
	RETURN
	(
	SELECT Name FROM WareHouses WHERE WareHouse_ID = @WAREHOUSE_ID
	)
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Invoice_Item_Amt_Left =====
CREATE FUNCTION Invoice_Item_Amt_Left
(@WAREHOUSE_ID INT = 0, @INVOICE_ITEM_ID BIGINT)
RETURNS DECIMAL(20,2)
AS
BEGIN
RETURN
(
SELECT ISNULL(SUM(Amt),0) FROM VW_Inventory
WHERE Invoice_Item_ID = @INVOICE_ITEM_ID
AND (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID
)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Invoice_Item_ID_Qty_Convert =====

CREATE FUNCTION Invoice_Item_ID_Qty_Convert
(@Invoice_Item_ID BIGINT, @Dest_Product_Package_ID INT, @Source_Qty INT)
RETURNS DECIMAL(20,3)
AS
BEGIN
RETURN
	(
	SELECT ISNULL(
	(SELECT 
		DBO.Product_Package_Qty_Convert(PRODUCT_PACKAGE_ID,@Dest_Product_Package_ID, @Source_Qty)
	FROM Invoice_Items
	WHERE Invoice_Item_ID = @Invoice_Item_ID
	),0)
	)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Invoice_Item_Qty_Left =====
CREATE FUNCTION Invoice_Item_Qty_Left
(@WAREHOUSE_ID INT = 0, @INVOICE_ITEM_ID BIGINT)
RETURNS INT
AS
BEGIN
RETURN
(
SELECT ISNULL(SUM(QTY),0) FROM VW_Inventory
WHERE Invoice_Item_ID = @INVOICE_ITEM_ID
AND (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID
)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Invoice_Item_Qty_Left_2 =====


create FUNCTION Invoice_Item_Qty_Left_2
(@WAREHOUSE_ID INT = 0, @INVOICE_ITEM_ID BIGINT)
RETURNS INT
AS
BEGIN
	RETURN
		(
			SELECT 
				ISNULL(SUM(QTY),0) 
			FROM VW_Inventory_2
			WHERE Invoice_Item_ID = @INVOICE_ITEM_ID
			AND (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID
		)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.last_attendance_date =====

create function last_attendance_date
(
	@patient_id bigint
)
returns date
as
begin
	declare 
		 @attendance_id bigint
		,@date			date
		
	select 
		@attendance_id = MAX(attendance_id)
	from Attendance
	where Patient_ID = @patient_id
	
	select
		@date = end_dt
	from Attendance
	where Attendance_ID = @attendance_id
	
	return @date
	
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.My_Branch_ID =====
CREATE FUNCTION My_Branch_ID()
RETURNS INT AS
BEGIN
	DECLARE  @RESULT_ID INT = dbo.My_Default('BR')
	RETURN  @RESULT_ID

END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.My_Default =====
CREATE FUNCTION [dbo].[My_Default](@DEFAULT CHAR(2))
RETURNS INT AS
BEGIN
	DECLARE  @RESULT_ID INT = DBO.USER_DEFAULT(SYSTEM_USER,@DEFAULT)
	RETURN  @RESULT_ID

END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.My_Facility_ID =====

CREATE FUNCTION [dbo].[My_Facility_ID]()
RETURNS INT AS
BEGIN
	DECLARE  @RESULT_ID INT = dbo.My_Default('FC')
	RETURN  @RESULT_ID

END



GO

-- ===== SQL_SCALAR_FUNCTION: dbo.My_WareHouse_ID =====
CREATE FUNCTION My_WareHouse_ID()
RETURNS INT AS
BEGIN
	DECLARE  @RESULT_ID INT = dbo.My_Default('WH')
	RETURN  @RESULT_ID

END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.nhis_GetCdiag =====
/* add the getcdiag function */
create function nhis_GetCdiag
(@form_id bigint, @col int)
returns nvarchar(100)
as
begin
	declare @result nvarchar(100)
	if (@col = 1)------------icd 10
	begin
	select top 1 @result = icd 
	from nhis_claim_diagnosis
	where form_id = @form_id
	order by amount, description desc
	end

	if (@col = 2)------------diagnosis
	begin
	select top 1 @result = [description]
	from nhis_claim_diagnosis
	where form_id = @form_id
	order by amount,description desc
	end

	return @result

end


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.nhis_max_service_id =====

create function nhis_max_service_id
(@attendance_id bigint)
returns int
as
begin
declare @service_id int

	select top 1
		@service_id = a.Service_ID 
	from Attendance_Service a, Service_List s, Service_Category c
	where a.Service_ID = s.Service_ID 
	and s.Category_ID = c.Category_ID
	and c.Group_ID in (2,3,4)
	and a.Attendance_ID = @attendance_id
	order by a.Amt desc
	
	return @service_id
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Number_To_Position =====

--SELECT DBO.Number_To_Position(22)

CREATE FUNCTION Number_To_Position(@Number as BIGINT) 
    RETURNS VARCHAR(1024)
AS

BEGIN
      DECLARE @Below20 TABLE (ID int identity(0,1), Word varchar(32))
      DECLARE @Below100 TABLE (ID int identity(2,1), Word varchar(32))
      INSERT @Below20 (Word) VALUES 
                        ( 'Zero'), ('First'),( 'Second' ), ( 'Third'),
                        ( 'Fourth' ), ( 'Fifth' ), ( 'Sixth' ), ( 'Seventh' ),
                        ( 'Eighth'), ( 'Nineth'), ( 'Tenth'), ( 'Eleventh' ),
                        ( 'Twelveth' ), ( 'Thirteenth' ), ( 'Fourteenth'),
                        ( 'Fifteenth' ), ('Sixteenth' ), ( 'Seventeen'),
                        ('Eighteenth' ), ( 'Nineteenth' ) 

       INSERT @Below100 VALUES ('Twenty'), ('Thirty'),('Forty'), ('Fifty'),
                               ('Sixty'), ('Seventy'), ('Eighty'), ('Ninety')

    declare @belowHundred as varchar(126) 

    if @Number > 99 begin
        select @belowHundred = dbo.Number_To_Position( @Number % 100)
    end

    DECLARE @English varchar(1024) = 

    (

      SELECT Case 
        WHEN @Number = 0 THEN  ''

        WHEN @Number BETWEEN 1 AND 19 
          THEN (SELECT Word FROM @Below20 WHERE ID=@Number)

       WHEN @Number BETWEEN 20 AND 99   
         THEN  (SELECT Word FROM @Below100 WHERE ID=@Number/10)+ '-' +
               dbo.Number_To_Position( @Number % 10) 

       WHEN @Number BETWEEN 100 AND 999   
         THEN  (dbo.Number_To_Position( @Number / 100)) +' Hundred '+
             Case WHEN @belowHundred <> '' THEN 'and ' + @belowHundred else @belowHundred end 

       WHEN @Number BETWEEN 1000 AND 999999   
         THEN  (dbo.Number_To_Position( @Number / 1000))+' Thousand '+
             dbo.Number_To_Position( @Number % 1000)  

       WHEN @Number BETWEEN 1000000 AND 999999999   
         THEN  (dbo.Number_To_Position( @Number / 1000000))+' Million '+
             dbo.Number_To_Position( @Number % 1000000) 

       WHEN @Number BETWEEN 1000000000 AND 999999999999   
         THEN  (dbo.Number_To_Position( @Number / 1000000000))+' Billion '+
             dbo.Number_To_Position( @Number % 1000000000) 

            ELSE ' INVALID INPUT' END
    )

    SELECT @English = RTRIM(@English)

    SELECT @English = RTRIM(LEFT(@English,len(@English)-1))
        WHERE RIGHT(@English,1)='-'

    RETURN (@English)

END 

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Number_To_Words =====
CREATE FUNCTION Number_To_Words(@Number as BIGINT) 
    RETURNS VARCHAR(1024)
AS

BEGIN
      DECLARE @Below20 TABLE (ID int identity(0,1), Word varchar(32))
      DECLARE @Below100 TABLE (ID int identity(2,1), Word varchar(32))
      INSERT @Below20 (Word) VALUES 
                        ( 'Zero'), ('One'),( 'Two' ), ( 'Three'),
                        ( 'Four' ), ( 'Five' ), ( 'Six' ), ( 'Seven' ),
                        ( 'Eight'), ( 'Nine'), ( 'Ten'), ( 'Eleven' ),
                        ( 'Twelve' ), ( 'Thirteen' ), ( 'Fourteen'),
                        ( 'Fifteen' ), ('Sixteen' ), ( 'Seventeen'),
                        ('Eighteen' ), ( 'Nineteen' ) 

       INSERT @Below100 VALUES ('Twenty'), ('Thirty'),('Forty'), ('Fifty'),
                               ('Sixty'), ('Seventy'), ('Eighty'), ('Ninety')

    declare @belowHundred as varchar(126) 

    if @Number > 99 begin
        select @belowHundred = dbo.Number_To_Words( @Number % 100)
    end

    DECLARE @English varchar(1024) = 

    (

      SELECT Case 
        WHEN @Number = 0 THEN  ''

        WHEN @Number BETWEEN 1 AND 19 
          THEN (SELECT Word FROM @Below20 WHERE ID=@Number)

       WHEN @Number BETWEEN 20 AND 99   
         THEN  (SELECT Word FROM @Below100 WHERE ID=@Number/10)+ '-' +
               dbo.Number_To_Words( @Number % 10) 

       WHEN @Number BETWEEN 100 AND 999   
         THEN  (dbo.Number_To_Words( @Number / 100)) +' Hundred '+
             Case WHEN @belowHundred <> '' THEN 'and ' + @belowHundred else @belowHundred end 

       WHEN @Number BETWEEN 1000 AND 999999   
         THEN  (dbo.Number_To_Words( @Number / 1000))+' Thousand '+
             dbo.Number_To_Words( @Number % 1000)  

       WHEN @Number BETWEEN 1000000 AND 999999999   
         THEN  (dbo.Number_To_Words( @Number / 1000000))+' Million '+
             dbo.Number_To_Words( @Number % 1000000) 

       WHEN @Number BETWEEN 1000000000 AND 999999999999   
         THEN  (dbo.Number_To_Words( @Number / 1000000000))+' Billion '+
             dbo.Number_To_Words( @Number % 1000000000) 

            ELSE ' INVALID INPUT' END
    )

    SELECT @English = RTRIM(@English)

    SELECT @English = RTRIM(LEFT(@English,len(@English)-1))
        WHERE RIGHT(@English,1)='-'

    RETURN (@English)

END 
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Product_Cost =====
CREATE FUNCTION Product_Cost
(@PRODUCT_PACKAGE_ID INT, @TARIFF_CODE_ID SMALLINT)
RETURNS DECIMAL(20,2)
AS
BEGIN
	DECLARE 
	 @WAREHOUSE_ID INT  = DBO.MY_WAREHOUSE_ID()
	,@DATE		DATE = CONVERT(DATE,GETDATE())
	,@RESULT	DECIMAL(20,2)
	
	SELECT @RESULT = DBO.WareHouse_Product_Cost(@WAREHOUSE_ID,@PRODUCT_PACKAGE_ID,@TARIFF_CODE_ID , @DATE)
	
	RETURN @RESULT
END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Product_Cost_By_Date =====

CREATE function product_cost_by_date
(@product_package_id int, @tariff_code_id smallint, @date date)
returns decimal(20,6)
as
begin
	declare 
	 @warehouse_id int  = dbo.my_warehouse_id()
	,@result	decimal(20,6)
	
	select @result = dbo.warehouse_product_cost(@warehouse_id, @product_package_id,@tariff_code_id , @date)
	
	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Product_Package_ID_Qty_Left =====
CREATE FUNCTION Product_Package_ID_Qty_Left
(@WAREHOUSE_ID INT = 0, @PRODUCT_PACKAGE_ID INT)
RETURNS INT
AS
BEGIN
RETURN
(
SELECT ISNULL(SUM(QTY),0) FROM VW_Inventory
WHERE Product_Package_ID = @PRODUCT_PACKAGE_ID
AND (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID
)
END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Product_Package_Qty_Convert =====

CREATE FUNCTION Product_Package_Qty_Convert
(@Source_Product_Package_ID INT, @Dest_Product_Package_ID INT, @Source_Qty INT)
RETURNS DECIMAL(20,3)
AS
BEGIN
	DECLARE 
	 @DEST_QTY DECIMAL(20,3)
	,@SOURCE_PRODUCT_TYPE_ID INT
	,@DEST_PRODUCT_TYPE_ID INT
	,@SOURCE_UNIT_QTY INT
	,@DEST_UNIT_QTY INT
	,@COUNT INT
	

	IF(@Source_Qty = 0)
	BEGIN
		RETURN 0
	END

	IF (@Source_Product_Package_ID = @Dest_Product_Package_ID)
	BEGIN
		RETURN -1
	END

	SELECT 
		@COUNT = COUNT(1)
	FROM Product_Packages
	WHERE Product_Package_ID = @Source_Product_Package_ID

	
	IF (@COUNT = 0)
	BEGIN
		RETURN -10
	END

	SELECT 
		@COUNT = COUNT(1)
	FROM Product_Packages
	WHERE Product_Package_ID = @Dest_Product_Package_ID
	
	IF (@COUNT = 0)
	BEGIN
		RETURN -20
	END
	
	SELECT 
		 @SOURCE_PRODUCT_TYPE_ID = Product_Type_ID
		,@SOURCE_UNIT_QTY = Qty
	FROM Product_Packages 
	WHERE Product_Package_ID = @Source_Product_Package_ID
	
	SELECT 
		 @DEST_PRODUCT_TYPE_ID = Product_Type_ID
		,@DEST_UNIT_QTY = Qty
	FROM Product_Packages 
	WHERE Product_Package_ID = @Dest_Product_Package_ID

	IF (@SOURCE_PRODUCT_TYPE_ID <> @DEST_PRODUCT_TYPE_ID)
	BEGIN
		RETURN -22
	END
	
	SELECT @DEST_QTY = CONVERT(DECIMAL(20,3),(@SOURCE_UNIT_QTY * @Source_Qty)) / CONVERT(DECIMAL(20,3),@DEST_UNIT_QTY)

	RETURN @DEST_QTY
	
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.ProperCase =====
create function ProperCase(@Text as varchar(8000))
returns varchar(8000)
as
begin
   declare @Reset bit;
   declare @Ret varchar(8000);
   declare @i int;
   declare @c char(1);

   select @Reset = 1, @i=1, @Ret = '';
   
   while (@i <= len(@Text))
   	select @c= substring(@Text,@i,1),
               @Ret = @Ret + case when @Reset=1 then UPPER(@c) else LOWER(@c) end,
               @Reset = case when @c like '[a-zA-Z]' then 0 else 1 end,
               @i = @i +1
   return @Ret
end
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.RemoveSpecialChar =====
CREATE FUNCTION RemoveSpecialChar (@s VARCHAR(1000)) 
RETURNS VARCHAR(1000) 
WITH SCHEMABINDING
    BEGIN
        IF @s IS NULL
            RETURN NULL
        DECLARE @s2 VARCHAR(256) = '',
                @l INT = LEN(@s),
                @p INT = 1

        WHILE @p <= @l
            BEGIN
                DECLARE @c INT
                SET @c = ASCII(SUBSTRING(@s, @p, 1))
                IF @c BETWEEN 48 AND 57
                   OR  @c BETWEEN 65 AND 90
                   OR  @c BETWEEN 97 AND 122
                    SET @s2 = @s2 + CHAR(@c)
                SET @p = @p + 1
            END

        IF LEN(@s2) = 0
            RETURN NULL

        RETURN @s2
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Service_Cost =====
CREATE FUNCTION Service_Cost
(@SERVICE_ID INT, @TARIFF_CODE_ID SMALLINT)
RETURNS DECIMAL(20,2)
AS
BEGIN
	DECLARE 
	 @BRANCH_ID INT  = DBO.MY_BRANCH_ID()
	,@DATE		DATE = CONVERT(DATE,GETDATE())
	,@RESULT	DECIMAL(20,2)
	
	SELECT @RESULT = DBO.Branch_Service_Cost(@BRANCH_ID,@SERVICE_ID,@TARIFF_CODE_ID , @DATE)
	
	RETURN @RESULT
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.strip_nonumeric =====
create function 
strip_nonumeric(@strtext varchar(1000))
returns varchar(1000)
as
begin
    while patindex('%[^0-9]%', @strtext) > 0
    begin
        set @strtext = stuff(@strtext, patindex('%[^0-9]%', @strtext), 1, '')
    end
    return @strtext
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.suser_deptname =====

create function suser_deptname()
returns varchar(300)
as
begin
	declare @result varchar(300)

	select
		@result = d.name
	from User_Defaults u, qdepts d
	where u.dept_id = d.dept_id
	and u.SysUser_Name = system_user

	return @result
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.suser_sbranchname =====
create function suser_sbranchname()
returns varchar(200)
as
begin 
declare @result varchar(200)

select @result = Name
from Facility_Branches
where Branch_ID = dbo.My_Branch_ID()

return @result
end
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.suser_sfacilityname =====
create function suser_sfacilityname()
returns varchar(200)
as
begin 
declare @result varchar(200)

select @result = Name
from Facility
where Facility_ID = dbo.My_Facility_ID()

return @result
end
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.suser_swarehousename =====
create function suser_swarehousename()
returns varchar(200)
as
begin 
declare @result varchar(200)

select @result = Name
from WareHouses
where WareHouse_ID = dbo.My_WareHouse_ID()

return @result
end
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Attendance_Amt =====

CREATE function t_attendance_amt
(
	 @attendance_id bigint
	,@criteria		varchar(50) = ''
	,@sub_criteria	varchar(50) = 'total'
	,@group_id		tinyint		= 1
)

returns decimal(20,2)
as
begin

	declare @amt decimal(20,2) = dbo.fn_attendance_amt
										(
											 @attendance_id
											,@criteria
											,@sub_criteria
											,@group_id
										)
	
	return @amt
	
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Attendance_Service_Amt =====

CREATE function t_attendance_service_amt
(@attendance_id bigint)
returns decimal(20,2)
as
begin

	declare @amt decimal(20,2) = dbo.fn_attendance_service_amt
										(
											@attendance_id
										)
	
	return @amt
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Attendance_Service_Amt_By_Grp =====

CREATE FUNCTION [dbo].[T_Attendance_Service_Amt_By_Grp]
(@Attendance_ID BIGINT, @GROUP_ID TINYINT)
RETURNS DECIMAL(20,2)
AS
BEGIN
	DECLARE @Charge_Principal BIT , @AMT DECIMAL(20,2), @AMT_D DECIMAL(20,2)

	SELECT
		@Charge_Principal = Charge_Principal
	FROM Attendance
	WHERE Attendance_ID = @Attendance_ID

	IF (@Charge_Principal = 0)
	BEGIN
		SELECT 
			@AMT = ISNULL(SUM(A.AMT),0) 
		FROM Attendance_Service A, VW_Service_List S
		WHERE A.Service_ID = S.Service_ID
		AND A.Attendance_ID = @Attendance_ID
		AND S.Group_ID = @GROUP_ID
	END

	IF (@Charge_Principal = 1)
	BEGIN
		SELECT 
			@AMT = ISNULL(MAX(A.AMT),0) 
		FROM Attendance_Service A, VW_Service_List S
		WHERE A.Service_ID = S.Service_ID
		AND A.Attendance_ID = @Attendance_ID
		AND S.Group_ID = @GROUP_ID
		
		SELECT 
			@AMT_D = ISNULL(MAX(A.AMT),0) 
		FROM VW_Attendance_Diagnosis A, VW_Service_List S
		WHERE A.Service_ID = S.Service_ID
		AND A.Attendance_ID = @Attendance_ID
		AND S.Group_ID = @GROUP_ID
		
		SELECT @AMT = (CASE WHEN @AMT < @AMT_D THEN @AMT_D ELSE @AMT END)
		
	END
	
	RETURN @AMT
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Attendance_Service_Exempt_Amt =====

CREATE FUNCTION T_Attendance_Service_Exempt_Amt
(@Attendance_ID BIGINT)
RETURNS DECIMAL(20,2)
AS
BEGIN
	DECLARE @Charge_Principal BIT , @AMT DECIMAL(20,2), @AMT_D DECIMAL(20,2)

	SELECT
		@Charge_Principal = Charge_Principal
	FROM Attendance
	WHERE Attendance_ID = @Attendance_ID

	IF (@Charge_Principal = 0)
	BEGIN
		SELECT 
			@AMT = ISNULL(SUM(AMT),0) 
		FROM Attendance_Service
		WHERE Attendance_Service_ID IN (SELECT Attendance_Service_ID FROM Attendance_Accreditor_Service_Exempts)
		AND Attendance_ID = @Attendance_ID
	END

	IF (@Charge_Principal = 1)
	BEGIN
	/*
		SELECT 
			@AMT = ISNULL(MAX(AMT),0) 
		FROM Attendance_Service
		WHERE Attendance_Service_ID IN (SELECT Attendance_Service_ID FROM Attendance_Accreditor_Service_Exempts)
		AND Attendance_ID = @Attendance_ID
		
		SELECT 
			@AMT_D = ISNULL(MAX(AMT),0) 
		FROM VW_Attendance_Diagnosis
		WHERE Attendance_ID = @Attendance_ID
		
		SELECT @AMT = (CASE WHEN @AMT < @AMT_D THEN @AMT_D ELSE @AMT END)
		*/
		SELECT @AMT = 0
	END
	
	RETURN @AMT
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Attendance_Service_Exempt_Amt_By_Grp =====

CREATE FUNCTION [dbo].[T_Attendance_Service_Exempt_Amt_By_Grp]
(@Attendance_ID BIGINT, @GROUP_ID TINYINT)
RETURNS DECIMAL(20,2)
AS
BEGIN
	DECLARE @Charge_Principal BIT , @AMT DECIMAL(20,2), @AMT_D DECIMAL(20,2)

	SELECT
		@Charge_Principal = Charge_Principal
	FROM Attendance
	WHERE Attendance_ID = @Attendance_ID

	IF (@Charge_Principal = 0)
	BEGIN
		SELECT 
			@AMT = ISNULL(SUM(AMT),0) 
		FROM Attendance_Service A, VW_Service_List S
		WHERE A.Service_ID = S.Service_ID
		AND A.Attendance_Service_ID IN (SELECT Attendance_Service_ID FROM Attendance_Accreditor_Service_Exempts)
		AND A.Attendance_ID = @Attendance_ID
		AND S.Group_ID = @GROUP_ID
	END

	IF (@Charge_Principal = 1)
	BEGIN
	/*
		SELECT 
			@AMT = ISNULL(MAX(AMT),0) 
		FROM Attendance_Service
		WHERE Attendance_Service_ID IN (SELECT Attendance_Service_ID FROM Attendance_Accreditor_Service_Exempts)
		AND Attendance_ID = @Attendance_ID
		
		SELECT 
			@AMT_D = ISNULL(MAX(AMT),0) 
		FROM VW_Attendance_Diagnosis
		WHERE Attendance_ID = @Attendance_ID
		
		SELECT @AMT = (CASE WHEN @AMT < @AMT_D THEN @AMT_D ELSE @AMT END)
		*/
		SELECT @AMT = 0
	END
	
	RETURN @AMT
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Can_Archive_Transfer =====

CREATE FUNCTION T_Can_Archive_Transfer(@Transfer_ID BIGINT)
RETURNS BIT
AS
BEGIN
		DECLARE 
		 @Orig_WareHouse_ID INT
		,@Dest_WareHouse_ID INT
		,@My_WareHouse_ID INT 
		,@RESULT BIT = 0

	SELECT 
		 @Orig_WareHouse_ID =  WareHouse_ID
		,@Dest_WareHouse_ID = Dest_WareHouse_ID
		,@My_WareHouse_ID = DBO.MY_WAREHOUSE_ID()
	FROM Item_Transfer WHERE Transfer_ID = @Transfer_ID


		SELECT 
			@RESULT = (CASE WHEN @My_WareHouse_ID = @Orig_WareHouse_ID THEN
							 S.Allow_Source_Archive 
							WHEN @My_WareHouse_ID = @Dest_WareHouse_ID THEN 
							 S.Allow_Dest_Archive ELSE 0 END)
		FROM Item_Transfer T, Item_Transfer_Status S
		WHERE T.Status_ID = S.Status_ID
		AND T.Transfer_ID = @Transfer_ID
		
		RETURN @RESULT


	RETURN @RESULT
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Can_Update_Transfer =====


CREATE FUNCTION T_Can_Update_Transfer(@Transfer_ID BIGINT)
RETURNS BIT
AS
BEGIN
		DECLARE 
		 @Orig_WareHouse_ID INT
		,@Dest_WareHouse_ID INT
		,@My_WareHouse_ID INT 
		,@RESULT BIT = 0

	SELECT 
		 @Orig_WareHouse_ID =  WareHouse_ID
		,@Dest_WareHouse_ID = Dest_WareHouse_ID
		,@My_WareHouse_ID = DBO.MY_WAREHOUSE_ID()
	FROM Item_Transfer WHERE Transfer_ID = @Transfer_ID

	IF (@My_WareHouse_ID = @Orig_WareHouse_ID) 
	BEGIN
		SELECT 
			@RESULT = S.Allow_Source_Update
		FROM Item_Transfer T, Item_Transfer_Status S
		WHERE T.Status_ID = S.Status_ID
		AND T.Transfer_ID = @Transfer_ID
		
		RETURN @RESULT
	END

	IF (@My_WareHouse_ID = @Dest_WareHouse_ID)
	BEGIN
		SELECT 
			@RESULT = S.Allow_Dest_Update
		FROM Item_Transfer T, Item_Transfer_Status S
		WHERE T.Status_ID = S.Status_ID
		AND T.Transfer_ID = @Transfer_ID
		
		RETURN @RESULT
	END

	RETURN @RESULT
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Can_View_Menu_ID =====
CREATE FUNCTION T_Can_View_Menu_ID
(@MENU_ID SMALLINT)
RETURNS BIT
AS
BEGIN
	RETURN
	(
	SELECT DBO.Can_View_Menu_ID(@MENU_ID, SUSER_SNAME())
	)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Can_View_Transfer =====

CREATE FUNCTION T_Can_View_Transfer(@Transfer_ID BIGINT)
RETURNS BIT
AS
BEGIN
		DECLARE 
		 @Orig_WareHouse_ID INT
		,@Dest_WareHouse_ID INT
		,@My_WareHouse_ID INT 
		,@RESULT BIT = 0

	SELECT 
		 @Orig_WareHouse_ID =  WareHouse_ID
		,@Dest_WareHouse_ID = Dest_WareHouse_ID
		,@My_WareHouse_ID = DBO.MY_WAREHOUSE_ID()
	FROM Item_Transfer WHERE Transfer_ID = @Transfer_ID

	IF (@My_WareHouse_ID = @Orig_WareHouse_ID) 
	BEGIN
		RETURN 1
	END

	IF (@My_WareHouse_ID = @Dest_WareHouse_ID)
	BEGIN
		SELECT 
			@RESULT = S.Allow_Dest_View
		FROM Item_Transfer T, Item_Transfer_Status S
		WHERE T.Status_ID = S.Status_ID
		AND T.Transfer_ID = @Transfer_ID
		
		RETURN @RESULT
	END

	RETURN @RESULT
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Detail_Log_Allow_Update =====
CREATE FUNCTION T_Detail_Log_Allow_Update
(@Detail_Log_ID BIGINT)
RETURNS BIT
AS
BEGIN
	RETURN
	(
		SELECT 
			Allow_Update 
		FROM Item_Detail_Log
		WHERE DETAIL_LOG_ID = @Detail_Log_ID
	)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Detail_Tran_Log_ID =====
CREATE FUNCTION T_Detail_Tran_Log_ID
(@Detail_Log_ID BIGINT)
RETURNS BIGINT
AS
BEGIN
	RETURN
	(
	 SELECT 
		Tran_Log_ID 
	 FROM Item_Detail_Log
	 WHERE Detail_Log_ID = @Detail_Log_ID
	)

END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Invoice_Allow_Update =====
CREATE FUNCTION T_Invoice_Allow_Update
(@INVOICE_ID BIGINT)
RETURNS BIT 
AS
BEGIN
	RETURN
	(
		SELECT 
			S.Allow_Update 
		FROM Invoice V, Invoice_Status S
		WHERE V.Status_ID = S.Status_ID
		AND V.Invoice_ID = @INVOICE_ID
	)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Invoice_Amt =====
CREATE FUNCTION F_Invoice_Amt(@INVOICE_ID BIGINT)
RETURNS DECIMAL(20,2)
AS
BEGIN
	RETURN
	(
	SELECT ISNULL(SUM(NET_AMT),0) FROM Invoice_Items WHERE INVOICE_ID = @INVOICE_ID
	)

END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.t_Invoice_Item_Amt_Left =====

create FUNCTION t_Invoice_Item_Amt_Left
(@WAREHOUSE_ID INT = 0, @INVOICE_ITEM_ID BIGINT)
RETURNS DECIMAL(20,2)
AS
BEGIN
RETURN
(
SELECT ISNULL(SUM(Amt),0) 
FROM fn_Invoice_item_history(@invoice_item_id)
where (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID
)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Invoice_Item_Count =====
CREATE FUNCTION T_Invoice_Item_Count(@INVOICE_ID BIGINT)
RETURNS INT
AS
BEGIN
	RETURN
	(
	SELECT ISNULL(COUNT(1),0) FROM Invoice_Items WHERE INVOICE_ID = @INVOICE_ID
	)

END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Invoice_Item_Qty_Left =====
create function T_Invoice_Item_Qty_Left
(@WAREHOUSE_ID int = 0, @INVOICE_ITEM_ID bigint)
RETURNS INT
AS
BEGIN
RETURN
(
SELECT ISNULL(SUM(QTY),0) 
FROM fn_Invoice_item_history(@invoice_item_id)
WHERE (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID
)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Is_Tran_Archived =====

CREATE FUNCTION T_Is_Tran_Archived(@Transfer_ID BIGINT)
RETURNS BIT
AS
BEGIN
RETURN
(
	SELECT ISNULL(
	(SELECT 
	(CASE WHEN DBO.My_WareHouse_ID() = WareHouse_ID THEN Source_Archived
		  WHEN DBO.My_WareHouse_ID() = Dest_WareHouse_ID THEN Dest_Archived
		  ELSE 0 END)
	FROM Item_Transfer 
	WHERE Transfer_ID = @Transfer_ID)
	,0)	
)

END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Item_Tran_Details_2_Count =====
CREATE FUNCTION T_Item_Tran_Details_2_Count
(@ID BIGINT)
RETURNS INT
AS
BEGIN
DECLARE @RESULT INT, @Tran_Log_ID BIGINT, @Invoice_Item_ID BIGINT
	SELECT 
		 @Tran_Log_ID = Tran_Log_ID
		,@Invoice_Item_ID = Invoice_Item_ID 
	FROM Item_Tran_Details_2
	WHERE ID = @ID
	
	SELECT 
		@RESULT = ISNULL(COUNT(*), 0) 
	FROM Item_Tran_Details_2
	WHERE Tran_Log_ID = @Tran_Log_ID
	AND  Invoice_Item_ID = @Invoice_Item_ID
	
	RETURN @RESULT
	
END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Item_Tran_Details_Count =====
CREATE FUNCTION T_Item_Tran_Details_Count
(@ID BIGINT)
RETURNS INT
AS
BEGIN
DECLARE @RESULT INT, @Tran_Log_ID BIGINT, @Invoice_Item_ID BIGINT
	SELECT 
		 @Tran_Log_ID = Tran_Log_ID
		,@Invoice_Item_ID = Invoice_Item_ID 
	FROM Item_Tran_Details
	WHERE ID = @ID
	
	SELECT 
		@RESULT = ISNULL(COUNT(*), 0) 
	FROM Item_Tran_Details
	WHERE Tran_Log_ID = @Tran_Log_ID
	AND  Invoice_Item_ID = @Invoice_Item_ID
	
	RETURN @RESULT
	
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Item_Transfer_IO =====

CREATE FUNCTION [dbo].[T_Item_Transfer_IO](@Transfer_ID BIGINT)
RETURNS TINYINT
AS
BEGIN
	RETURN
		(
				SELECT 
					(CASE WHEN DBO.My_WareHouse_ID() = WareHouse_ID THEN 1
						  WHEN DBO.My_WareHouse_ID() = Dest_WareHouse_ID THEN 2 
					ELSE 0 END)
				FROM Item_Transfer T, Item_Transfer_Status S
				WHERE T.Status_ID = S.Status_ID
				AND T.Transfer_ID = @Transfer_ID
		)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Patient_Bal =====

CREATE FUNCTION T_Patient_Bal
(@PATIENT_ID BIGINT)
RETURNS DECIMAL(20,2)
AS
BEGIN
	DECLARE @BAL DECIMAL(20,2) = DBO.Get_Patient_Bal(@PATIENT_ID,'01-01-2000', '01-01-2000', 'CUR_BAL')
	RETURN @BAL
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Tran_Log_Allow_Update =====
CREATE FUNCTION T_Tran_Log_Allow_Update
(@Tran_Log_ID BIGINT)
RETURNS BIT 
AS
BEGIN
	RETURN
	(
		SELECT 
			S.Allow_Update 
		FROM Item_Tran_Log L, Tran_Status S
		WHERE L.Status_ID = S.Status_ID
		AND L.Tran_Log_ID = @Tran_Log_ID
	)
END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Tran_Log_Amt =====
CREATE FUNCTION T_Tran_Log_Amt(@TRAN_LOG_ID BIGINT)
RETURNS DECIMAL(20,2)
AS
BEGIN
	RETURN
		(
		SELECT 
			ISNULL(SUM(ABS(Amt)),0) 
		FROM VW_Inventory
		WHERE Tran_Log_ID = @TRAN_LOG_ID
		)
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Tran_Log_Detail_Table =====

CREATE FUNCTION T_Tran_Log_Detail_Table
(@TRAN_LOG_ID BIGINT)
RETURNS SYSNAME
AS
BEGIN
	RETURN
	(
	SELECT 
		(CASE WHEN L.Tariff_Code_ID IS NULL THEN 'Item_Tran_Details' ELSE 'Item_Tran_Details_2' END)
	FROM Item_Tran_Log L
	WHERE L.Tran_Log_ID = @TRAN_LOG_ID

	)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Tran_Log_Detail_Table_ID =====

CREATE FUNCTION [dbo].[T_Tran_Log_Detail_Table_ID]
(@TRAN_LOG_ID BIGINT)
RETURNS TINYINT
AS
BEGIN
	RETURN
	(
	SELECT 
		(CASE WHEN L.Tariff_Code_ID IS NULL THEN 1 ELSE 2 END)
	FROM Item_Tran_Log L
	WHERE L.Tran_Log_ID = @TRAN_LOG_ID

	)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Tran_Log_Exempt_Amt =====
CREATE FUNCTION T_Tran_Log_Exempt_Amt(@TRAN_LOG_ID BIGINT)
RETURNS DECIMAL(20,2)
AS
BEGIN
	RETURN
		(
		SELECT 
			ISNULL(SUM(ABS(V.Amt)),0) 
		FROM VW_Inventory V, Attendance_Accreditor_Product_Exempts X
		WHERE X.Detail_Log_ID = V.Detail_Log_ID
		AND V.Tran_Log_ID = @TRAN_LOG_ID
		)
END


GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Tran_Log_Qty =====
CREATE FUNCTION T_Tran_Log_Items(@TRAN_LOG_ID BIGINT)
RETURNS INT
AS
BEGIN
RETURN
	(
	SELECT 
		ISNULL(SUM(ABS(QTY)),0) 
	FROM VW_Inventory
	WHERE Tran_Log_ID = @TRAN_LOG_ID
	)
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.T_Transfer_Tran_Log_ID =====

CREATE FUNCTION T_Transfer_Tran_Log_ID(@Transfer_ID BIGINT)
RETURNS BIGINT
AS
BEGIN
		DECLARE 
		 @Source_WareHouse_ID	INT
		,@Dest_WareHouse_ID		INT
		,@My_WareHouse_ID		INT
		,@Source_Tran_Log_ID	BIGINT
		,@Dest_Tran_Log_ID		BIGINT

	SELECT 
		 @Source_WareHouse_ID =  WareHouse_ID
		,@Dest_WareHouse_ID = Dest_WareHouse_ID
		,@My_WareHouse_ID = DBO.MY_WAREHOUSE_ID()
		,@Source_Tran_Log_ID = Tran_Log_ID
		,@Dest_Tran_Log_ID = Dest_Tran_Log_ID
	FROM Item_Transfer WHERE Transfer_ID = @Transfer_ID

	IF (@My_WareHouse_ID = @Source_WareHouse_ID) 
	BEGIN
		RETURN @Source_Tran_Log_ID
	END

	IF (@My_WareHouse_ID = @Dest_WareHouse_ID)
	BEGIN
		RETURN @Dest_Tran_Log_ID
	END

	RETURN 0
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_can_update_menu =====
create function tn_can_update_menu(@menu_id int)
returns bit
as
begin
	return
		(
			select dbo.fn_has_menu_permit(@menu_id, system_user,'Update')
		)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_get_attendance_bed_amt =====

create function tn_get_attendance_bed_amt
(@attendance_bed_id numeric(30))
returns decimal(20,2)
as
begin
	return
	(
		select dbo.fn_get_attendance_bed_amt(@attendance_bed_id)
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_get_attendance_bed_days =====

create function tn_get_attendance_bed_days
(@attendance_bed_id numeric(30,0))
returns int
as
begin
	return
	(
		select dbo.fn_get_attendance_bed_days(@attendance_bed_id)
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_inventory_batch_calc_amt_left =====
create function tn_inventory_batch_calc_amt_left
(@inventory_item_id bigint, @warehouse_id int = null)
returns decimal(20,2)
as
begin
	return
	(
		select dbo.fn_inventory_batch_calc_amt_left(@inventory_item_id, @warehouse_id)
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_inventory_batch_calc_qty_left =====
create function tn_inventory_batch_calc_qty_left
(@inventory_item_id bigint, @warehouse_id int = null)
returns bigint
as
begin
	return
	(
		select dbo.fn_inventory_batch_calc_qty_left(@inventory_item_id, @warehouse_id)
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_inventory_batch_get_amt_left =====
create function tn_inventory_batch_get_amt_left
(@inventory_item_id bigint, @warehouse_id int = null)
returns decimal(20,2)
as
begin
	return
	(
	 select dbo.fn_inventory_batch_get_amt_left(@inventory_item_id, @warehouse_id)
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_inventory_batch_get_qty_left =====
create function tn_inventory_batch_get_qty_left
(@inventory_item_id bigint, @warehouse_id int = null)
returns bigint
as
begin
	return
	(
	 select dbo.fn_inventory_batch_get_qty_left(@inventory_item_id, @warehouse_id)
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_inventory_batch_get_rate =====
create function tn_inventory_batch_get_rate
(@inventory_item_id bigint, @warehouse_id int = null)
returns decimal(20,2)
as
begin
	return
	(
		select dbo.fn_inventory_batch_get_rate(@inventory_item_id, @warehouse_id)
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_inventory_product_calc_amt_left =====

create function tn_inventory_product_calc_amt_left
(@product_package_id int, @warehouse_id int = null)
returns decimal(20,2)
as
begin
	return
	(
		select dbo.fn_inventory_product_calc_amt_left(@product_package_id, @warehouse_id)
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_inventory_product_calc_qty_left =====
create function tn_inventory_product_calc_qty_left
(@product_package_id int, @warehouse_id int = null)
returns bigint
as
begin
	return
	(
		select dbo.fn_inventory_product_calc_qty_left(@product_package_id, @warehouse_id)
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_inventory_product_get_amt_left =====
create function tn_inventory_product_get_amt_left
(@product_package_id int, @warehouse_id int = null)
returns decimal(20,2)
as
begin
	return
	(
		select dbo.fn_inventory_product_get_amt_left(@product_package_id, @warehouse_id)
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_inventory_product_get_qty_left =====
create function tn_inventory_product_get_qty_left
(@product_package_id int, @warehouse_id int = null)
returns bigint
as
begin
	return
	(
		select dbo.fn_inventory_product_get_qty_left(@product_package_id, @warehouse_id)
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_inventory_request_required_utype_id =====
create function tn_inventory_request_required_utype_id(@request_id bigint)
returns tinyint
as
begin
	return
	(
		select 
			rs.required_utype_id
		from requests r, request_status rs
		where r.status_id = rs.status_id
		and request_id = @request_id
	)
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.tn_inventory_request_viewer_utype_id =====
create function tn_inventory_request_viewer_utype_id(@request_id bigint)
returns  tinyint
as
begin
	 return
	 (
		select dbo.fn_inventory_request_viewer_utype_id(@request_id)
	 )
end

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.Today =====
CREATE FUNCTION Today()
RETURNS DATE AS
BEGIN
RETURN CONVERT(DATE, GETDATE())
END
GO

-- ===== SQL_SCALAR_FUNCTION: dbo.User_Default =====
CREATE function User_Default
(@SYSUSER_NAME  SYSNAME,@DEFAULT CHAR(2))
RETURNS INT
AS
BEGIN
	DECLARE @DEFAULT_ID INT = 0, @FACILITY_ID INT

	if(@DEFAULT = 'DP')
	begin
			select
				@DEFAULT_ID = dept_id
			FROM USER_DEFAULTS
			WHERE SYSUSER_NAME = @SYSUSER_NAME

		SELECT @DEFAULT_ID = ISNULL(@DEFAULT_ID, 0)

		RETURN @DEFAULT_ID 

	end

	IF (@DEFAULT IN ('WH','BR'))
	BEGIN

			SELECT 
				@DEFAULT_ID =(CASE @DEFAULT 
								WHEN 'WH' THEN WAREHOUSE_ID 
								WHEN 'BR' THEN BRANCH_ID
								ELSE 0 END)
			FROM USER_DEFAULTS
			WHERE SYSUSER_NAME = @SYSUSER_NAME
				
		SELECT @DEFAULT_ID = ISNULL(@DEFAULT_ID, 0)

		RETURN @DEFAULT_ID 
	END

	IF (@DEFAULT IN ('FC'))
	BEGIN
		SELECT 
			@DEFAULT_ID = Facility_ID 
		FROM Facility_Branches
		WHERE Branch_ID = DBO.User_Default(@SYSUSER_NAME,'BR')
		
		RETURN @DEFAULT_ID 
	END
	
	RETURN 0
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.WareHouse_Branch_ID =====

CREATE FUNCTION WareHouse_Branch_ID
(@WAREHOUSE_ID INT)
RETURNS INT
AS
BEGIN
	RETURN
	(
		SELECT Branch_ID 
		FROM WareHouses 
		WHERE WareHouse_ID = @WAREHOUSE_ID
	)
END

GO

-- ===== SQL_SCALAR_FUNCTION: dbo.WareHouse_Product_Cost =====
CREATE function WareHouse_Product_Cost
(@warehouse_id int, @product_package_id int, @tariff_code_id smallint, @date date)
returns decimal(20,6)
as
begin
declare @result decimal(20,6), @branch_id int, @billing_module_id smallint

	select 
		@branch_id = branch_id 
	from warehouses 
	where warehouse_id = @warehouse_id

	select
		@billing_module_id = drug_billing_module_id
	from tariff_codes
	where tariff_code_id = @tariff_code_id

	set @result = dbo.fn_branch_product_tariff(@branch_id, @billing_module_id, @product_package_id, @date)

	return @result

end

GO

-- ===== SQL_SCALAR_FUNCTION: mch.fnGetNumbersOnly =====

create function mch.fnGetNumbersOnly(@pn nvarchar(500))
 Returns float
  as
 begin
      Declare @r varchar(max) ='', @len int ,@c char(1), @x int = 0
      Select @len = len(@pn)
      while @x <= @len 
      begin
        Select @c = SUBSTRING(@pn,@x,1)
        if ISNUMERIC(@c) = 1 and @c <> '-'
         Select @r = @r + @c
       Select @x = @x +1
      end
    return @r
end

GO

-- ===== SQL_SCALAR_FUNCTION: mch.fnSplitCamelCase =====
-------------------------------------------------------------------MCH SUPPORTING TABLE----------------------------------
create Function mch.fnSplitCamelCase(@String nvarChar(4000))
Returns nvarChar(4000)
AS
Begin

    Declare @KeepValues as varchar(50)
    Set @KeepValues = '%[^ ][A-Z]%'
    While PatIndex(@KeepValues collate Latin1_General_Bin, @String) > 0
        Set @String = Stuff(@String, PatIndex(@KeepValues collate Latin1_General_Bin, @String) + 1, 0, ' ')

    Return @String
End

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_attendance_charge_items =====


CREATE function fn_attendance_charge_items
(
	  @attendance_id  bigint
	 ,@charge_code	  smallint
	 ,@payer		  char(1) = null
)
returns @tbl table 
	(id					int identity primary key
	,item_id			int				not null
	,date				date			not null
	,description		varchar(300)	not null
	,amt				decimal(20,2)	not null
	,entity_category_id	tinyint			not null
	,entity_group_id	int				not null
	,[entity_id]		bigint			not null
	,list_id			bigint			not null
	,FinancialCategoryID smallint		not null
	,ItemGuid			uniqueidentifier not null)
as
begin
	declare 
		 @group_id		int			= 0
		,@category_id	tinyint		= 0
		,@principal		bit			= 0
		,@max_id		numeric(30) = 0
		,@max_amt		decimal(20,2) = 0

		select
			 @group_id		= group_id
			,@category_id	= category_id
			,@payer			= isnull(@payer, 'B')
			,@principal		= (case @payer when 'A' then a.charge_principal else 0 end)
		from charge_codes c, attendance a
		where c.charge_code = @charge_code
		and a.attendance_id = @attendance_id

		if (@category_id = 1)
		begin

			if(@principal = 1)
			begin

				select 
					@max_amt = max((case @payer when 'P' then amt_p when 'A' then amt_a else amt end))
				from fn_attendance_services(@attendance_id) t
								
				select top 1 
					@max_id = t.id
				from fn_attendance_services(@attendance_id) t
				where (case @payer when 'P' then amt_p when 'A' then amt_a else amt end) = @max_amt
				order by amt_a desc

				insert @tbl(item_id, date,description,amt, entity_category_id, entity_group_id, [entity_id], list_id, FinancialCategoryID, ItemGuid)
				select
					 item_id	 = t.id
					,date		 = t.service_date
					,description = convert(varchar(300),t.service_desc)
					,amt		 = (case when @max_id = t.id then @max_amt else 0 end)
					,category_id = @category_id
					,group_id	 = t.group_id
					,entity_item_id = t.[entity_id]
					,list_id		= t.list_id
					,FinancialCategoryID = t.FinancialCategoryID
					,ItemGuid			= t.ItemGuid
				from fn_attendance_services(@attendance_id) t
				where (case @group_id when 0 then 0 else t.group_id end) = @group_id
			end

			if(@principal = 0)
			begin
				insert into @tbl(item_id, date,description,amt, entity_category_id, entity_group_id, [entity_id], list_id, FinancialCategoryID, ItemGuid)
				select
					 item_id	 = t.id
					,date		 = t.service_date
					,description = convert(varchar(300),t.service_desc)
					,amt		 = (case @payer when 'P' then amt_p when 'A' then amt_a else amt end)
					,category_id = @category_id
					,group_id	 = t.group_id
					,entity_item_id = t.[entity_id]
					,list_id		= t.list_id
					,FinancialCategoryID = t.FinancialCategoryID
					,ItemGuid	= t.ItemGuid
				from fn_attendance_services(@attendance_id) t
				where (case @group_id when 0 then 0 else t.group_id end) = @group_id
			end
		end

		if (@category_id = 2)
		begin
			insert into @tbl(item_id, date, description,amt, entity_category_id, entity_group_id, [entity_id], list_id, FinancialCategoryID, ItemGuid)
			select
				 item_id	 = t.id
				,date		 = t.issue_date
				,description = convert(varchar(300), t.description)
				,amt		 = (case @payer when 'A' then amt_a when 'P' then amt_p else amt end)
				,category_id = @category_id
				,group_id	 = t.category_id
				,entity_item_id = t.[entity_id]
				,list_id		= t.list_id
				,FinancialCategoryID = t.FinancialCategoryID
				,ItemGuid	= t.ItemGuid
			from fn_attendance_items(@attendance_id) t
			where (case @group_id when 0 then 0 else t.category_id end) = @group_id
		end

		if (@category_id = 3)
		begin
			insert into @tbl(item_id, date, description,amt, entity_category_id, entity_group_id, [entity_id], list_id, FinancialCategoryID, ItemGuid)
			select
				 item_id	 = ab.attendance_bed_id
				,date		 = ab.start_date
				,description = convert(varchar(300), 'Accommodation for ' + convert(varchar(10), ab.days)  + ' Day(s) at'
								+ w.name + ' Ward, Room ' + ' ' +  r.room_no + ', In Bed# ' +  b.bed_no + '  (' + bt.description + ')')
				,amt		 = (case when @payer in ('A','P') and @payer = ab.payer_type_id then ab.amt
									 when @payer in ('A','P') and @payer != ab.payer_type_id then 0
									 else ab.amt end)
				,category_id = @category_id
				,group_id	 = 0
				,entity_item_id = ab.bed_id
				,list_id	 = ab.attendance_bed_id
				,FinancialCategoryID = 6
				,ItemGuid			= ab.ItemGuid
			from attendance_beds ab, wards w, rooms r, beds b, bed_types bt
			where ab.attendance_id = @attendance_id
			and ab.bed_id = b.bed_id
			and b.bed_type_id = bt.bed_type_id
			and b.room_id = r.room_id
			and r.ward_id = w.ward_id
		end

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_attendance_charge_items_ext =====

CREATE function fn_attendance_charge_items_ext
(
	  @attendance_id  bigint
	 ,@charge_code	  smallint
	 ,@payer		  char(1) = null
)
returns @tbl table 
	(id				int identity primary key
	,item_id		int			  not null
	,date			date		  not null
	,description	varchar(300)  not null
	,amt			decimal(20,2) not null
	,charge_code	int			  not null
	,entity_category_id	tinyint			not null
	,entity_group_id	int				not null
	,[entity_id]		bigint			not null
	,list_id			bigint			not null
	,FinancialCategoryID smallint		not null
	,ItemGuid			uniqueidentifier not null)
as
begin
	declare @flag int = 0, @category_id tinyint = 0

	declare @charge_codes  table(id				int identity primary key 
								,charge_code	int      not null unique
								,category_id	tinyint  not null)

	set @payer = isnull(@payer, 'B')

	insert into @charge_codes(charge_code, category_id)
	select 
		charge_code, category_id
	from dbo.fn_charge_codes_hierarchy(@charge_code)
	where charge_code != @charge_code
	order by level desc

	select 
		@flag = count(1)
	from @charge_codes

	if (@flag = 0)
	begin
		insert @tbl(item_id, date,description,amt, entity_category_id, entity_group_id, charge_code, [entity_id], list_id,FinancialCategoryID,ItemGuid)
		select item_id, date,description,amt,entity_category_id, entity_group_id, @charge_code, [entity_id], list_id,FinancialCategoryID,ItemGuid
		from dbo.fn_attendance_charge_items(@attendance_id, @charge_code, @payer)
		return
	end

	while @flag > 0
	begin
		select top 1
			 @charge_code = charge_code
			,@category_id =  category_id
		from @charge_codes

		insert @tbl(item_id, date,description,amt, entity_category_id, entity_group_id, charge_code, [entity_id], list_id,FinancialCategoryID,ItemGuid)
		select item_id, date,description,amt, entity_category_id, entity_group_id, @charge_code, [entity_id], list_id,FinancialCategoryID,ItemGuid
		from dbo.fn_attendance_charge_items(@attendance_id, @charge_code, @payer) f
		where f.entity_category_id = @category_id
		and f.item_id not in (select nf.item_id 
							from @tbl nt, dbo.fn_attendance_charge_items(@attendance_id, @charge_code, @payer) nf
							where nt.entity_category_id = nf.entity_category_id
							and nt.item_id = nf.item_id)

		delete from @charge_codes where charge_code = @charge_code

		select @flag = count(1)	from @charge_codes
	end

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_attendance_drug_admin =====
CREATE function [dbo].[fn_attendance_drug_admin]
(@attendance_id bigint)
returns
			@tbl table (tbl_id				int identity primary key
					   ,product_package_id	bigint			not null
					   ,description			varchar(400)	not null
					   ,date_dt				date			not null
					   ,dates				varchar(50)			null
					   ,ds01				varchar(300)		null
					   ,ds02				varchar(300)		null
					   ,ds03				varchar(300)		null
					   ,ds04				varchar(300)		null
					   ,ds05				varchar(300)		null
					   ,ds06				varchar(300)		null
					   ,ds07				varchar(300)		null
					   ,ds08				varchar(300)		null
					   ,ds09				varchar(300)		null
					   ,ds10				varchar(300)		null
					   ,ds11				varchar(300)		null
					   ,ds12				varchar(300)		null
					   ,ds13				varchar(300)		null
					   ,ds14				varchar(300)		null
					   ,ds15				varchar(300)		null)
as
begin
	declare @flag int = 0

	declare @dat  table(dat_id				int identity primary key
					   ,product_package_id	bigint			not null
					   ,description			varchar(400)	not null
					   ,dose				varchar(50)		not null
					   ,date_dt				date			not null
					   ,time_tm				time			not null
					   ,create_by			sysname			not null
					   ,tbl_id				int					null)

	declare @val table
					(val_id			int identity primary key
					 ,dat_id		int				not null
					 ,tbl_id		int				not null
					 ,val			varchar(300)	not null
					 ,col			int				not null)



	insert into @dat(product_package_id,description,dose, date_dt, time_tm, create_by)
	select
		 product_package_id	= a.product_package_id
		,description		= p.name +  isnull((select top 1  ' (' + usage + ')' from inventory v where 
										 v.tran_log_id = atd.Tran_Log_ID 
										 and v.product_package_id = a.product_package_id),'')
		,dose				= convert(varchar(100), a.qty)	+ ' ' + a.dose
		,date_dt			= convert(date, a.admin_dt)
		,time_tm			= convert(time, a.admin_dt)
		,create_by			= a.create_by
	from attendance_drug_admin a, product_packages pp, Product_Types pt, products p, attendance atd
	where a.product_package_id	= pp.product_package_id
	and pp.Product_Type_ID		= pt.Product_Type_ID
	and pt.product_id			= p.product_id
	and a.attendance_id			= atd.attendance_id
	and atd.Attendance_ID = @attendance_id
	order by admin_dt asc

	insert into @tbl(product_package_id,description,date_dt)
	select distinct
		product_package_id
		,description
		,date_dt
	from @dat
	order by description, date_dt

	update @dat set
		tbl_id = t.tbl_id
	from @dat d, @tbl t
	where d.product_package_id = t.product_package_id
	and d.date_dt = t.date_dt

	insert into @val(dat_id,tbl_id, val,col)
	select
		 dat_id
		,tbl_id
		,val	 = dbo.format$(time_tm,'hh:mm tt') 
					+ char(13) + char(10) + dose
					+ char(13) + char(10) + create_by		
		,col	 = row_number() over(partition by tbl_id order by dat_id)
	from @dat


		update @tbl set
			 dates = dbo.format$(date_dt,'dd/MMM/yyyy')
			,ds01 = (select val from @val where tbl_id = t.tbl_id and col = 1)
			,ds02 = (select val from @val where tbl_id = t.tbl_id and col = 2)
			,ds03 = (select val from @val where tbl_id = t.tbl_id and col = 3)
			,ds04 = (select val from @val where tbl_id = t.tbl_id and col = 4)
			,ds05 = (select val from @val where tbl_id = t.tbl_id and col = 5)
			,ds06 = (select val from @val where tbl_id = t.tbl_id and col = 6)
			,ds07 = (select val from @val where tbl_id = t.tbl_id and col = 7)
			,ds08 = (select val from @val where tbl_id = t.tbl_id and col = 8)
			,ds09 = (select val from @val where tbl_id = t.tbl_id and col = 9)
			,ds10 = (select val from @val where tbl_id = t.tbl_id and col = 10)
			,ds11 = (select val from @val where tbl_id = t.tbl_id and col = 11)
			,ds12 = (select val from @val where tbl_id = t.tbl_id and col = 12)
			,ds13 = (select val from @val where tbl_id = t.tbl_id and col = 13)
			,ds14 = (select val from @val where tbl_id = t.tbl_id and col = 14)
			,ds15 = (select val from @val where tbl_id = t.tbl_id and col = 15)
		from @tbl t

	return

end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_attendance_payment_breakdown =====

CREATE function fn_attendance_payment_breakdown
(@attendance_id bigint, @charge_code int)
returns @tbl table
		([id]					int identity primary key
		,[date]					date
		,[description]			varchar(300)
		,debit					decimal(20,2) default(0) not null
		,credit					decimal(20,2) default(0) not null
		,bal					decimal(20,2) default(0) not null
		,entity_category_id		tinyint
		,entity_group_id		int
		,[entity_id]			bigint
		,list_id				bigint
		,charge_code			int
		,FinancialCategoryID	smallint		not null
		,ItemGuid				uniqueidentifier not null)
as
begin
	declare 
		 @flag			int = 1
		,@count			int = 0
		,@payments		decimal(20,2) = 0
		,@header		varchar(300)  = ''
		,@total_desc	varchar(300) = ''



	select 
		@header = convert(varchar(300),'Break Down On ' + description)
	from charge_codes
	where charge_code = @charge_code

	select
		@payments = isnull(sum(amt * effect), 0)
	from dbo.fn_attendance_payment_items_ext(@attendance_id,@charge_code)

	insert @tbl(date,description,debit,entity_category_id,entity_group_id,[entity_id],list_id, charge_code,FinancialCategoryID,ItemGuid)
	select
		 date,description,amt
		,entity_category_id
		,entity_group_id
		,[entity_id]
		,list_id
		,charge_code
		,FinancialCategoryID
		,ItemGuid
		from dbo.fn_attendance_charge_items_ext(@attendance_id,@charge_code,'P')

	select 
		@total_desc = (case when left(description,5) = 'Total' then description else 'Total ' + description end)
	from charge_codes 
	where charge_code = @charge_code

	insert @tbl(description, debit,credit,entity_category_id,entity_group_id,[entity_id],list_id, charge_code,FinancialCategoryID, ItemGuid)
	select
		 description		= @total_desc
		,debit				= (case when @payments < 0 then @payments else 0 end)
		,credit				= (case when @payments > 0 then @payments else 0 end)
		,entity_category_id = category_id 
		,entity_group_id    = group_id
		,[entity_id]		= 0
		,list_id			= 0
		,charge_code		= @charge_code
		,FinancialCategoryID = c.FinancialCategoryID
		,ItemGuid			 = c.ItemGuid
	from charge_codes c
	where charge_code = @charge_code

	select 
		 @count = count(1)
		,@flag = 1
	from @tbl

	while (@flag <= @count)
	begin
		update @tbl set 
			bal = isnull((select sum(credit - debit) from @tbl where id <= @flag), 0)
		where id = @flag

		set @flag = @flag + 1
	end

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_attendance_payment_items =====

CREATE function  fn_attendance_payment_items
(
	  @attendance_id  bigint
	 ,@charge_code	  smallint
)
	returns @tbl table 
		(id					int identity primary key
		,receipt_id			bigint			not null
		,date				date			not null
		,description		varchar(300)	not null
		,amt				decimal(20,2)	not null
		,effect				smallint		not null
		,entity_category_id	tinyint			not null
		,entity_group_id	int				not null
		,[entity_id]		bigint			not null
		,list_id			bigint			not null
		,FinancialCategoryID smallint		not null
		,ItemGuid			uniqueidentifier not null)
as
begin

	insert  @tbl(receipt_id,date,description,amt,effect,entity_category_id,entity_group_id,[entity_id],list_id,FinancialCategoryID,ItemGuid)
	select
		 receipt_id			 = h.Receipt_ID
		,date				 = h.Payment_Dt
		,description		 = isnull(h.Description,j.Description)
		,amt				 = h.Amt
		,effect				 = j.Value
		,entity_category_id	 = h.entity_category_id
		,entity_group_id	 = h.entity_group_id
		,[entity_id]		 = h.[entity_id]
		,list_id			 = h.list_id
		,FinancialCategoryID = h.FinancialCategoryID
		,ItemGuid			 = h.ItemGuid
	from Patient_Pmt_History h, Payment_Journal j
	where h.Journal_ID =  j.Journal_ID
	and h.attendance_id = @attendance_id
	and h.charge_code = @charge_code

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_attendance_payment_items_ext =====

CREATE function fn_attendance_payment_items_ext
(
	  @attendance_id  bigint
	 ,@charge_code	  smallint
)
returns @tbl table 
	(id					int identity primary key
	,receipt_id			bigint		  not null
	,date				date		  not null
	,description		varchar(300)  not null
	,amt				decimal(20,2) not null
	,effect				smallint	  not null
	,charge_code		int			  not null
	,entity_category_id	tinyint		  not null
	,entity_group_id	int			  not null
	,[entity_id]		bigint		  not null
	,list_id			bigint		  not null
	,FinancialCategoryID smallint		not null
	,ItemGuid			uniqueidentifier not null)
as
begin
	declare @flag int = 0, @category_id tinyint = 0

	declare @charge_codes  table(id				int identity primary key 
								,charge_code	int      not null unique)

	insert into @charge_codes(charge_code)
	select 
		 charge_code
	from dbo.fn_charge_codes_hierarchy(@charge_code)
	order by level desc


	select 
		@flag = count(1)
	from @charge_codes

	while @flag > 0
	begin
		select top 1
			 @charge_code = charge_code
		from @charge_codes

		insert @tbl(receipt_id,date,description,amt,effect,entity_category_id,entity_group_id,[entity_id],list_id, charge_code,FinancialCategoryID,ItemGuid)
		select
			 receipt_id			 = h.Receipt_ID
			,date				 = h.date
			,description		 = h.Description
			,amt				 = h.Amt
			,effect				 = h.effect
			,entity_category_id	 = h.entity_category_id
			,entity_group_id	 = h.entity_group_id
			,[entity_id]		 = h.[entity_id]
			,list_id			 = h.list_id
			,charge_code		 = @charge_code
			,FinancialCategoryID = h.FinancialCategoryID
			,ItemGuid			 = h.ItemGuid
		from fn_attendance_payment_items(@attendance_id, @charge_code) h
		where h.receipt_id not in (select receipt_id from @tbl)

		delete from @charge_codes where charge_code = @charge_code

		select @flag = count(1)	from @charge_codes
	end

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_attendance_payments =====
CREATE function fn_attendance_payments
(@attendance_id bigint)
returns @tbl table(id			int identity primary key
				  ,receipt_id	bigint		  not null unique
				  ,date			date		  not null
				  ,time			time		  not null
				  ,description	varchar(300)  not null
				  ,amt			decimal(20,2) not null
				  ,amt_a		decimal(20,2) not null
				  ,amt_p		decimal(20,2) not null
				  ,payer		char(1)		  not null
				  ,effect		smallint	  not null
				  ,entity_category_id	tinyint default(0) not null
				  ,entity_group_id		int default(0) not null
				  ,[entity_id]			bigint default(0) not null)
as
begin

insert into @tbl(receipt_id,date, time,description,amt,amt_a, amt_p,payer,effect, entity_category_id, entity_group_id, [entity_id])
select
	 receipt_id  = h.Receipt_ID
	,date		 = h.Payment_Dt
	,time		 = h.Payment_Tm
	,description = isnull(h.Description, 'Payment')
	,amt		 = h.Amt
	,amt_a		 = 0
	,amt_p		 = h.Amt
	,payer		 = 'P'
	,effect		 = j.Value
	,entity_category_id = h.entity_category_id
	,entity_group_id	= h.entity_group_id
	,[entity_id]		= h.[entity_id]
from Patient_Pmt_History h, Payment_Journal j
where h.Journal_ID = j.Journal_ID
and attendance_id = @attendance_id

return

end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_attendance_service_results =====
CREATE function fn_attendance_service_results
(@attendance_id bigint)
returns 
	 @display table
		(display_id		int identity primary key
		,Accepted		bit			 null
		,date			datetime	 null
		,description	varchar(500) null
		,result			varchar(300) null
		,normal			varchar(300) null
		,units			varchar(50)  null
		,comments		varchar(500) null
		,result_id		numeric(30)	 null default(0)
		,at_service_id	bigint		 null
		,template_id	int			 null
		,service_id		int			 null
		,SortOrder		int			not null default(0)
		,CreatedBy		sysname			null
		,CreatedOn		datetime		null)
as
begin

	declare @at_service_id	bigint, @count int = 0

	declare @tests table (id			int  identity primary key
						 ,Accepted		bit			 not null
						 ,at_service_id	bigint		 not null
						 ,service_dt	datetime	 not null
						 ,service_id	bigint		 not null
						 ,template_id	int			 not null
						 ,test_desc		varchar(500) not null
						 ,result_desc	varchar(500) not null
						 ,normal		varchar(100)	 null
						 ,units			varchar(50)	 not null
						 ,result_dt		datetime		 null
						 ,result_val	varchar(300) not null default('...')
						 ,result_id		numeric(30)	 not null default(0)
						 ,comments		varchar(500)	 null
						 ,SortOrder		int			 not null default(0)
						 ,CreatedOn		datetime		 null
						 ,CreatedBy		sysname			 null)
	
	 insert  @tests (Accepted
					,at_service_id
					,service_dt
					,service_id
					,template_id
					,test_desc
					,result_desc
					,result_id
					,normal
					,units
					,SortOrder)
	select
		 Accepted		= a.Accepted
		,at_service_id	 = a.attendance_service_id
		,service_dt	 = a.service_dt
		,service_id  = a.service_id
		,template_id = t.template_id
		,test_desc	 = s.Description
		,result_desc = t.description
		,result_id	 = isnull((select 
							result_id
						from attendance_service_results r
						where r.attendance_service_id = a.attendance_service_id
						and r.template_id = t.template_id), 0)
		,normal		 = t.normal
		,units		 = t.units
		,SortOrder	 = t.SortOrder
	from Attendance_Service a, service_result_templates t
	, Service_List s, Service_Category c, Service_Groups g
	where a.Service_ID = t.service_id
	and a.service_id = s.service_id
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and g.Group_ID = 2
	and a.attendance_id = @attendance_id


	update @tests set 
		 result_val = rtrim(ltrim(r.result))
		,comments	= r.comments
		,result_dt	= r.result_dt
		,CreatedBy = r.create_by
		,CreatedOn = r.create_dt
	from @tests t, attendance_service_results r
	where t.result_id = r.result_id


	select 
		@count = count(1)
	from @tests

	while @count > 0
	begin
		select top 1
			@at_service_id  = at_service_id
		from @tests

		select 
			@count = count(1) 
		from @tests 
		where at_service_id = @at_service_id

			if (@count = 1)
			begin
				insert @display(Accepted, date, description, result, normal, units
								,comments, result_id, at_service_id
								,template_id, service_id, SortOrder
								,CreatedBy, CreatedOn)
				select
					 Accepted		= t.Accepted
					,date			= t.service_dt
					,description	= t.test_desc
					,result			= isnull(t.result_val,'...')
					,normal			= t.normal
					,units			= t.units
					,comments		= t.comments
					,result_id		= t.result_id
					,at_service_id	= t.at_service_id
					,template_id	= t.template_id
					,service_id		= t.service_id
					,SortOrder		= t.SortOrder
					,CreatedBy		= t.CreatedBy
					,CreatedOn		= t.CreatedOn
				from @tests t
				where at_service_id = @at_service_id
			end

			if (@count > 1)
			begin
				insert @display(Accepted, date, description)
				select top 1
					 Accepted		= t.Accepted
					,date			= t.service_dt
					,description	= t.test_desc
				from @tests t
				where at_service_id = @at_service_id

				insert @display(Accepted, date, description, result, normal, units
								,comments, result_id, at_service_id
								,template_id, service_id, SortOrder
								,CreatedBy, CreatedOn)
				select
					Accepted		= null
					,date			= null
					,description	= '  -  ' + t.result_desc
					,result			= isnull(t.result_val,'...')
					,normal			= t.normal
					,units			= t.units
					,comments		= t.comments
					,result_id		= t.result_id
					,at_service_id	= t.at_service_id
					,template_id	= t.template_id
					,service_id		= t.service_id
					,SortOrder		= t.SortOrder
					,CreatedBy		= t.CreatedBy
					,CreatedOn		= t.CreatedOn
				from @tests t
				where at_service_id = @at_service_id
				order by SortOrder
			end

			delete from @tests where at_service_id = @at_service_id

			select @count = count(1) from @tests

			if (@count > 0)
			begin
				insert @display(comments) values ('')
			end

	end

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_bill_drugs_given =====

create function fn_bill_drugs_given
(@attendance_id bigint)
returns @tbl table
	(detail_log_id			numeric(30) primary key
	,product_package_id		int
	,dosage					varchar(300)
	,physician_id			int
	,effect_dt				date
	,invoice_item_id		bigint)
as
begin
	insert into @tbl(detail_log_id, product_package_id, dosage, physician_id, effect_dt, invoice_item_id)
	select
		 detail_log_id		= v.detail_log_id
		,product_package_id = v.product_package_id
		,dosages			= v.usage
		,physician_id		= v.physician_id
		,effect_dt			= v.[date]
		,invoice_item_id	= v.invoice_item_id
	from inventory v , attendance a
	where v.tran_log_id = a.tran_log_id
	and a.attendance_id = @attendance_id

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_bill_drugs_prescribed =====

CREATE function [dbo].[fn_bill_drugs_prescribed]
(@attendance_id bigint)
returns @tbl table
	(request_id			numeric(30) primary key
	,product_package_id int
	,dosage				varchar(300)
	,physician_id		int
	,effect_dt			date
	,invoice_item_id	bigint
	,RequestDateTime	datetime
	,Guid				uniqueidentifier)
as
begin
	insert @tbl(request_id, product_package_id, dosage, physician_id, effect_dt, invoice_item_id,RequestDateTime, Guid)
	select
		  request_id			= r.request_id
		 ,product_package_id
		 ,dosage
		 ,physician_id
		 ,effect_dt				= r.request_date
		 ,invoice_item_id		=  (select top 1 
										invoice_item_id 
									from inventory_batch_display 
									where product_package_id = r.product_package_id
									and warehouse_id =  dbo.my_warehouse_id()
									and qty	>  0
									order by qty desc)
		,RequestDateTime		= r.created_on
		,Guid				    = r.Guid
	from attendance_product_requests r
	where r.attendance_id = @attendance_id

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_bill_drugs_prescribed_ungiven =====

CREATE function fn_bill_drugs_prescribed_ungiven
(@attendance_id bigint)
returns @tbl table
	(id					int identity primary key
	,tran_log_id		bigint
	,invoice_item_id	bigint
	,issue_dt			date
	,physician_id		int
	,dosage				varchar(300)
	,request_id			numeric(30)
	,RequestDateTime	datetime
	,Guid				uniqueidentifier)
as
begin
	declare @tran_log_id bigint

	select @tran_log_id = tran_log_id from attendance where attendance_id = @attendance_id

	insert @tbl(tran_log_id, invoice_item_id, issue_dt, physician_id, dosage, request_id,RequestDateTime, Guid)
	select 
		  tran_log_id		= @tran_log_id
		 ,invoice_item_id	= b.invoice_item_id
		 ,issue_dt			= b.effect_dt
		 ,physician_id		= b.physician_id
		 ,dosage			= b.dosage
		 ,request_id		= b.request_id
		 ,RequestDateTime	= b.RequestDateTime
		 ,Guid				= b.Guid
	from fn_bill_drugs_prescribed(@attendance_id) b
	where Guid not in (select Guid from inventory)
	--where b.request_id not in
		--(select 
		--		p.request_id
		-- from fn_bill_drugs_prescribed(@attendance_id) p
		-- ,fn_bill_drugs_given(@attendance_id) g
		-- where p.product_package_id = g.product_package_id
		-- and p.effect_dt	= g.effect_dt
		-- )
	 and invoice_item_id is not null

	 return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_charge_codes_hierarchy =====

CREATE function fn_charge_codes_hierarchy
(@charge_code smallint = 0)
returns @tbl table
	(
		 charge_code	smallint primary key not null
		,description	sysname			not null
		,category_id	tinyint			not null
		,group_id		int				not null
		,parent_code	smallint		null
		,[level]		smallint		not null
		,effect			smallint		not null
	) 
as
begin
	with hierarchy as
	(
	select 
		 charge_code	= l.charge_code
		,description	= l.description
		,category_id	= l.category_id
		,group_id		= l.group_id
		,parent_code	= convert(int,l.parent_code)
		,level_depth	= convert(int,0)
		,effect			= l.effect
	from charge_codes l
	where (case @charge_code when 0 then isnull(l.parent_code,0) else charge_code end) = @charge_code
	union all
	select  
		 charge_code	= l.charge_code
		,description	= l.description
		,category_id	= l.category_id
		,group_id		= l.group_id
		,parent_code	= convert(int,l.parent_code)
		,level_depth	= convert(int,h.level_depth + 1)
		,effect			= l.effect
	from charge_codes l, hierarchy h
	where h.charge_code = l.parent_code
	)
	
	insert into @tbl
	select
		 charge_code	= l.charge_code
		,description	= l.description
		,category_id	= l.category_id
		,group_id		= l.group_id
		,parent_code	= convert(int,l.parent_code)
		,[level]		= convert(int,l.level_depth)
		,effect			= l.effect
	from hierarchy l
	
	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_inventory_request_get_viewer_sides =====
CREATE function fn_inventory_request_get_viewer_sides(@request_id bigint)
returns @tbl table(warehouse_id int not null primary key, side_id tinyint not null)
as
begin
	insert into @tbl(warehouse_id, side_id)
	select request_warehouse_id, 1 from requests where request_id = @request_id
	insert into @tbl(warehouse_id, side_id)
	select supply_warehouse_id, 2 from requests where request_id = @request_id
	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_queue_remarks =====
create function fn_queue_remarks
(@queue_id numeric(30))
returns @tbl table
	(log_id numeric(30) primary key
	,remarks varchar(300) not null)
as
begin

	insert into @tbl(remarks,log_id)
	select
		remarks, log_id = min(log_id)
	from queue_log
	where queue_id = @queue_id
	and remarks  is not null
	group by remarks

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fn_queue_status =====
create function fn_queue_status
(@queue_id numeric(30))
returns @tbl table
	(log_id		numeric(30) primary key
	,status_id	tinyint not null
	,step_id	int		not null)
as
begin

	insert into @tbl(log_id, status_id, step_id)
	select
		 log_id = min(log_id)
		,status_id
		,step_id
	from queue_log
	where queue_id = @queue_id
	group by status_id,step_id

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.FnAttendanceServiceResultPrint =====
Create function FnAttendanceServiceResultPrint
(@AttendanceID bigint)
returns 
	 @Display table
		(DisplayID		int identity primary key
		,Date			datetime	 null
		,Description	varchar(500) null
		,Result			varchar(300) null
		,Normal			varchar(300) null
		,Units			varchar(50)  null
		,Comments		varchar(500) null
		,ResultID		numeric(30)	 null default(0)
		,AtServiceID	bigint		 null
		,TemplateID		int			 null
		,ServiceID		int			 null
		,SortOrder		int			not null default(0)
		,CreatedBy		sysname			null
		,CreatedOn		datetime		null)
as
begin

	declare @at_service_id	bigint, @count int = 0

	declare @tests table (id			int  identity primary key
						 ,at_service_id	bigint		 not null
						 ,service_dt	datetime	 not null
						 ,service_id	bigint		 not null
						 ,template_id	int			 not null
						 ,test_desc		varchar(500) not null
						 ,result_desc	varchar(500) not null
						 ,normal		varchar(100)	 null
						 ,units			varchar(50)	 not null
						 ,result_dt		datetime		 null
						 ,result_val	varchar(300) not null default('...')
						 ,result_id		numeric(30)	 not null default(0)
						 ,Comments		varchar(500)	 null
						 ,SortOrder		int			 not null default(0)
						 ,CreatedOn		datetime		 null
						 ,CreatedBy		sysname			 null)
	
	 insert @tests (at_service_id
						 ,service_dt
						 ,service_id
						 ,template_id
						 ,test_desc
						 ,result_desc
						 ,result_id
						 ,normal
						 ,units
						 ,SortOrder)
	select
		 at_service_id	 = a.attendance_service_id
		,service_dt	 = a.service_dt
		,service_id  = a.service_id
		,template_id = t.template_id
		,test_desc	 = s.Description
		,result_desc = t.description
		,result_id	 = isnull((select 
							result_id
						from attendance_service_results r
						where r.attendance_service_id = a.attendance_service_id
						and r.template_id = t.template_id), 0)
		,normal		 = t.normal
		,units		 = t.units
		,SortOrder	 = t.SortOrder
	from Attendance_Service a, service_result_templates t
	, Service_List s, Service_Category c, Service_Groups g
	where a.Service_ID = t.service_id
	and a.service_id = s.service_id
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and g.Group_ID = 2
	and a.[Print] = 1
	and a.attendance_id = @AttendanceID


	update @tests set 
		 result_val = rtrim(ltrim(r.result))
		,comments	= r.comments
		,result_dt	= r.result_dt
		,CreatedBy = r.create_by
		,CreatedOn = r.create_dt
	from @tests t, attendance_service_results r
	where t.result_id = r.result_id


	select 
		@count = count(1)
	from @tests

	while @count > 0
	begin
		select top 1
			@at_service_id  = at_service_id
		from @tests

		select 
			@count = count(1) 
		from @tests 
		where at_service_id = @at_service_id

			if (@count = 1)
			begin
				insert @display(date, description, result, normal, units
								,comments, ResultID, atserviceid
								,templateid, serviceid, SortOrder
								,CreatedBy, CreatedOn)
				select
					 date			= t.service_dt
					,description	= t.test_desc
					,result			= isnull(t.result_val,'...')
					,normal			= t.normal
					,units			= t.units
					,comments		= t.comments
					,result_id		= t.result_id
					,at_service_id	= t.at_service_id
					,template_id	= t.template_id
					,service_id		= t.service_id
					,SortOrder		= t.SortOrder
					,CreatedBy		= t.CreatedBy
					,CreatedOn		= t.CreatedOn
				from @tests t
				where at_service_id = @at_service_id
			end

			if (@count > 1)
			begin
				insert into @display(date, description)
				select top 1
					 date			= t.service_dt
					,description	= t.test_desc
				from @tests t
				where at_service_id = @at_service_id

				insert @display(date, description, result, normal, units
								,comments, resultid, atserviceid
								,templateid, serviceid, SortOrder
								,CreatedBy, CreatedOn)
				select
					 date			= null
					,description	= '  -  ' + t.result_desc
					,result			= isnull(t.result_val,'...')
					,normal			= t.normal
					,units			= t.units
					,comments		= t.comments
					,result_id		= t.result_id
					,at_service_id	= t.at_service_id
					,template_id	= t.template_id
					,service_id		= t.service_id
					,SortOrder		= t.SortOrder
					,CreatedBy		= t.CreatedBy
					,CreatedOn		= t.CreatedOn
				from @tests t
				where at_service_id = @at_service_id
				order by SortOrder
			end

			delete from @tests where at_service_id = @at_service_id

			select @count = count(1) from @tests

			if (@count > 0)
			begin
				insert @display(comments) values ('')
			end

	end

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.fnSplitFullName =====
CREATE FUNCTION fnSplitFullName
(
    @FullName NVARCHAR(4000)
)
RETURNS @Parts TABLE
(
    FirstName  NVARCHAR(200),
    MiddleName NVARCHAR(400),
    LastName   NVARCHAR(200)
)
AS
BEGIN
    -- handle NULL / empty
    IF @FullName IS NULL OR LTRIM(RTRIM(@FullName)) = ''
    BEGIN
        INSERT INTO @Parts VALUES (NULL, NULL, NULL)
        RETURN
    END

    DECLARE @s NVARCHAR(4000)
    SET @s = LTRIM(RTRIM(@FullName))

    -- collapse multiple spaces to single space
    WHILE CHARINDEX('  ', @s) > 0
        SET @s = REPLACE(@s, '  ', ' ')

    DECLARE @firstSpace INT = CHARINDEX(' ', @s)
    DECLARE @lastSpace  INT = CASE 
                                WHEN CHARINDEX(' ', REVERSE(@s)) = 0 THEN 0 
                                ELSE LEN(@s) - CHARINDEX(' ', REVERSE(@s)) + 1 
                              END

    IF @firstSpace = 0
    BEGIN
        -- single name only
        INSERT INTO @Parts VALUES (@s, NULL, NULL)
    END
    ELSE IF @firstSpace = @lastSpace
    BEGIN
        -- exactly two names: First and Last
        INSERT INTO @Parts VALUES(
            LEFT(@s, @firstSpace - 1),
            NULL,
            RIGHT(@s, LEN(@s) - @firstSpace)
        )
    END
    ELSE
    BEGIN
        -- three or more parts: First, Middle (everything between), Last
        INSERT INTO @Parts VALUES(
            LEFT(@s, @firstSpace - 1),
            SUBSTRING(@s, @firstSpace + 1, @lastSpace - @firstSpace - 1),
            RIGHT(@s, LEN(@s) - @lastSpace)
        )
    END

    RETURN
END

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.FnSplitSentence =====
CREATE function FnSplitSentence
(@Sentence varchar(8000),@Chars int)
returns @CharSplit table 
   ([Rows] int,
   Sentence varchar(500),
   Chars int)

AS
begin
   --Declare variables
   declare 
    @lineoftext varchar(500)
   ,@lastspace int
   ,@charsleft int
   ,@rownumber int


   --Initialise variables
   select 
	@charsleft = len(@sentence)
   ,@rownumber = 0
   ,@Chars = @Chars + 1

   while @charsleft > 0
   begin
      set @lineoftext = left(@sentence, @Chars)

      set @lastspace = charindex(' ', reverse(@lineoftext),1)
      set @lineoftext = left(@lineoftext, @Chars - @lastspace)

      set @sentence = ltrim(substring(@sentence,(@Chars + 1)-@lastspace,1000))
      set @charsleft = len(@sentence)   
      set @rownumber = @rownumber + 1

      insert @CharSplit
      select @rownumber,@lineoftext,len(@lineoftext)
   end

   return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.FNSplitSentenceInto25Chars =====
create function FNSplitSentenceInto25Chars	
(@sentence varchar(8000))
returns @CharSplit table
	(RowNumber		tinyint
	,LineOfText		varchar(1000)
	,LengthOfText	tinyint)
as
begin

	declare 
		 @lineoftext varchar(26)
		,@lastspace tinyint
		,@charsleft tinyint
		,@rownumber tinyint

	select @charsleft = len(@sentence), @rownumber = 0
	
	while @charsleft > 0

	begin
		--Retrieve the first 26 chars. If the 26th char is a space, we can just take the first 25 chars
		--as our string. If the 26th char is not a space, find the space nearest to the end
		set @lineoftext = left(@sentence,26)
		set @lastspace = charindex(' ',reverse(@lineoftext),1)
		set @lineoftext = left(@lineoftext,26-@lastspace)
		set @sentence = ltrim(substring(@sentence,27-@lastspace,1000))
		set @charsleft = len(@sentence)
		set @rownumber = @rownumber+1

		insert @CharSplit(RowNumber,LineOfText,LengthOfText)
		select @rownumber, @lineoftext, len(@lineoftext)
	end

	return

end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.FNSplitSentenceMax =====
create function FNSplitSentenceMax
(@sentence varchar(8000), @MaxLineLength int)
returns @CharSplit table
	(RowNumber		int
	,LineOfText		varchar(1000)
	,LengthOfText	int)
as
begin

	declare 
		 @lineoftext varchar(1000)
		,@lastspace int
		,@charsleft int
		,@rownumber int
		,@MinLen	int = @MaxLineLength + 1
		,@MaxLen	int = @MaxLineLength + 2
		
	select @charsleft = len(@sentence), @rownumber = 0
	
	while @charsleft > 0
	begin
		set @lineoftext = left(@sentence,@MinLen)
		set @lastspace = charindex(' ',reverse(@lineoftext),1)
		set @lineoftext = left(@lineoftext,@MinLen - @lastspace)
		set @sentence = ltrim(substring(@sentence,@MaxLen - @lastspace,1000))
		set @charsleft = len(@sentence)
		set @rownumber = @rownumber + 1

		insert @CharSplit(RowNumber,LineOfText,LengthOfText)
		select @rownumber, @lineoftext, len(@lineoftext)
	end

	return
end

GO

-- ===== SQL_TABLE_VALUED_FUNCTION: dbo.FnWrapSentence =====
CREATE function FnWrapSentence
 (@Text varchar(8000),@MaxLen int)
 returns
  @SentenceTable table(SentenceID int identity Primary key, Sentence varchar(8000), SentenceLen int)
 as
 begin
	 declare
		 @Counter int = 0
		,@Sentence varchar(8000) = ''
		,@SentenceLen int = 0
		,@WordID int
		,@Word varchar(8000)
		,@WordLen int = 0

		declare @WordTable table(WordID int identity, Word varchar(8000), WordLen int)

		insert @WordTable(Word,WordLen)
		select Word = Word, WordLen = WordLength from dbo.XmlsplitString(@Text, ' ')

		select @Counter  = count(1) from @WordTable

		while @Counter > 0
		begin
			select top 1 
				 @WordID = WordID
				,@Word = Word
				,@WordLen = WordLen
			from @WordTable
			order by WordID

			delete from @WordTable where WordID = @WordID
			select @Counter  = count(1) from @WordTable	

			set @SentenceLen = @SentenceLen + @WordLen + 1
					
			if(@SentenceLen <= @MaxLen)
			begin
				if (@Sentence = '')
				begin
					set @Sentence = @Word
				end
				else
				begin
					set @Sentence = @Sentence + ' ' + @Word
				end
				
				if(@Counter = 0)
				begin
					insert @SentenceTable(Sentence,SentenceLen) values(@Sentence,len(@Sentence))
					select @SentenceLen = @WordLen, @Sentence = @Word			
				end
				
			end

			if(@SentenceLen > @MaxLen)
			begin
				insert @SentenceTable(Sentence,SentenceLen) values(@Sentence,len(@Sentence))
				select @SentenceLen = @WordLen, @Sentence = @Word
			end
		end
		
		return
	end

GO
