-- ===== SQL_TRIGGER: dbo.TempTriggerMedicalNotesLogTableAdd ON MedicalNotesLogTable =====

create trigger TempTriggerMedicalNotesLogTableAdd
on MedicalNotesLogTable
for insert
as
begin
	
	truncate table tmp.LogTable
	truncate table tmp.GroupTable
	
	insert tmp.LogTable(LogID,AttendanceID,CategoryID,Guid, Notes)
	select LogID,AttendanceID,CategoryID,Guid,Notes from inserted
	
	insert tmp.GroupTable(AttendanceID,CategoryID,LogID)
	select  AttendanceID, CategoryID, LogID = min(LogID)
	from tmp.LogTable
	group by AttendanceID,CategoryID

	update g set
		g.Guid = l.Guid
	from tmp.GroupTable g, tmp.LogTable l
	where g.LogID = l.LogID
	
	update g set
		 g.Exist = 1
		,g.NoteID = n.NoteID
	from tmp.GroupTable g, MedicalNotesTable n
	where g.AttendanceID = n.AttendanceID
	and g.CategoryID = n.CategoryID
	
	insert MedicalNotesTable(AttendanceID,CategoryID,Notes,Guid)
	select 
		 AttendanceID
		,CategoryID
		,Notes = dbo.FnWrapText(Notes,80)
		,Guid 
	from tmp.LogTable
	where LogID in (select LogID from tmp.GroupTable where Exist = 0)

	update g set
		g.NoteID = n.NoteID
	from tmp.GroupTable g,MedicalNotesTable n
	where g.Guid = n.Guid
	
	 update l set
		l.LogType = 'A'
	 from tmp.LogTable l, tmp.GroupTable g
	 where l.LogID = g.LogID
	 and g.Exist = 0
	 
	 update l set
		l.LogType = 'U'
	from tmp.LogTable l, tmp.GroupTable g
	where l.LogID = g.LogID
	and g.Exist = 1
		
	 update l set
		l.NoteID = g.NoteID
	 from tmp.LogTable l, tmp.GroupTable g
	 where l.AttendanceID = g.AttendanceID
	 and l.CategoryID = g.CategoryID
	
	update n set
		 n.NoteID = l.NoteID
		,LogType = l.LogType
	from MedicalNotesLogTable n, tmp.LogTable l
	where n.LogID  = l.LogID
	
	update n set
		n.Notes = dbo.FnGetMedicalNotes(n.NoteID)
	from MedicalNotesTable n
	where n.NoteID in (select NoteID from tmp.GroupTable)
end

GO

-- ===== SQL_TRIGGER: dbo.trg_App_Menu_Users_delete ON App_Menu_Users =====


 CREATE trigger [dbo].[trg_App_Menu_Users_delete]
  on [dbo].[App_Menu_Users] for delete
  as
  begin

	  if (system_user ! = 'SA') 
	  begin
		raiserror('Only SA is allowed such priveledge',16,1)
		rollback
	  end
  
  end

GO

-- ===== SQL_TRIGGER: dbo.trg_App_Menu_Users_insert_update ON App_Menu_Users =====

 CREATE trigger [dbo].[trg_App_Menu_Users_insert_update]
  on [dbo].[App_Menu_Users] for insert,update
  as
  begin
   
	  if (system_user ! = 'SA') 
	  begin
		raiserror('Only SA is allowed such priveledge',16,1)
		rollback
	  end
  
  end

GO

-- ===== SQL_TRIGGER: dbo.trg_attendance_beds_insert_delete ON attendance_beds =====

create trigger trg_attendance_beds_insert_delete
on attendance_beds for delete
as
begin
	declare @flag int = 0

	select 
		@flag = count(1)
	from deleted n, attendance a, Attendance_Status s
	where n.attendance_id = a.Attendance_ID
	and a.Status_ID = s.Status_ID
	and s.Allow_Update = 0

	if(@flag > 0)
	begin
		raiserror('Attendance Status Does not permit Delete  !!!',16,1)
		rollback tran
		return
	end
end

GO

-- ===== SQL_TRIGGER: dbo.trg_attendance_beds_insert_update ON attendance_beds =====

create trigger trg_attendance_beds_insert_update
on attendance_beds for insert, update
as
begin

	declare @flag int = 0

	select 
		@flag = count(1)
	from inserted n, attendance a, Attendance_Status s
	where n.attendance_id = a.Attendance_ID
	and a.Status_ID = s.Status_ID
	and s.Allow_Update = 0

	if(@flag > 0)
	begin
		raiserror('Attendance Status Does not permit Add, Edit  !!!',16,1)
		rollback tran
		return
	end

	update attendance_beds set
		 rate			= dbo.fn_get_room_rate(b.room_id, a.billing_module_id, a.Start_Dt)
		,payer_type_id	= dbo.fn_get_room_payer_type_id(b.room_id, a.billing_module_id, a.Start_Dt)
		,modify_by		= system_user
		,modify_on		= getdate()
	from attendance_beds ab, inserted n, attendance a, beds b
	where ab.attendance_bed_id = n.attendance_bed_id
	and n.attendance_id = a.Attendance_ID 
	and n.bed_id = b.bed_id
	
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_ATTENDANCE_DELETE ON Attendance =====
CREATE TRIGGER TRG_ATTENDANCE_DELETE
ON Attendance
AFTER DELETE 
AS
BEGIN
DECLARE @Tran_Log_ID BIGINT
	 SELECT  @Tran_Log_ID = Tran_Log_ID FROM deleted
	 
	DELETE FROM Item_Tran_Log
	WHERE Tran_Log_ID = @Tran_Log_ID

END
GO

-- ===== SQL_TRIGGER: dbo.trg_attendance_diagnosis_notes_update ON attendance_diagnosis_notes =====

create trigger trg_attendance_diagnosis_notes_update
on attendance_diagnosis_notes
for update
as
begin
	update attendance_diagnosis_notes set
	 modify_by = system_user
	,modify_dt = getdate()
	where note_id in (select note_id from inserted)
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_Attendance_Diagnosis_Update_Delete ON Attendance_Diagnosis =====
CREATE TRIGGER [dbo].[TRG_Attendance_Diagnosis_Update_Delete]
ON [dbo].[Attendance_Diagnosis] FOR UPDATE, DELETE
AS
BEGIN
	DECLARE @ALLOW_UPDATE BIT
	SELECT @ALLOW_UPDATE = DBO.Get_Attendance_Allow_Update_Status(Attendance_ID) FROM DELETED
	IF (@ALLOW_UPDATE = 0)
	BEGIN
		RAISERROR ('Cannot delete/Update Diagnosis For Attendance Status.', 16, 1)
		ROLLBACK TRAN
        RETURN
	END
END

GO

-- ===== SQL_TRIGGER: dbo.TRG_Attendance_Images_Update_Delete ON Attendance_Images =====
CREATE TRIGGER [dbo].[TRG_Attendance_Images_Update_Delete]
ON [dbo].[Attendance_Images] FOR UPDATE, DELETE
AS
BEGIN
	DECLARE @ALLOW_UPDATE BIT
	SELECT @ALLOW_UPDATE = DBO.Get_Attendance_Allow_Update_Status(Attendance_ID) FROM DELETED
	IF (@ALLOW_UPDATE = 0)
	BEGIN
		RAISERROR ('Cannot delete/Update Image For Attendance Status.', 16, 1)
		ROLLBACK TRAN
        RETURN
	END
END

GO

-- ===== SQL_TRIGGER: dbo.TRG_ATTENDANCE_INSERT ON Attendance =====
CREATE trigger TRG_ATTENDANCE_INSERT
on Attendance
for insert 
as
begin

	declare 
		 @attendance_id			bigint
		,@card_id				bigint
		,@tariff_code_id		int
		,@remarks				varchar(100)
		,@allow_card_use		bit
		,@active_claims_count	int
		,@card_expiry_dt		date
		,@tran_log_id			bigint
		,@start_date			date
		,@start_time			time
		,@date_time				datetime

	select 
		 @attendance_id = attendance_id 
		,@card_id = card_id
		,@start_date = start_dt
		,@start_time = start_tm
		,@tariff_code_id = tariff_code_id
	from inserted

	select 
		 @allow_card_use = cs.allow_use
		,@card_expiry_dt = cd.end_dt
	from patient_cards cd, card_status cs 
	where cd.status_id = cs.status_id
	and cd.card_id = @card_id

	if (@allow_card_use = 0)
	begin
		raiserror('card status does not permit use, action failed!!!', 16,1)
		rollback tran
		return 
	end

	if (@card_expiry_dt < dbo.today())
	begin
		raiserror('card expired, action failed!!!', 16,1)
		rollback tran
		return 
	end
	
	select 
		@active_claims_count = count(1) 
	from attendance a,attendance_status s 
	where  a.status_id = s.status_id
	and a.card_id = @card_id
	and s.allow_update = 1

	if(@active_claims_count > 1)
	begin
		raiserror('patient has existing claim, action failed!!!', 16,1)
		rollback tran
		return 
	end

	  
	 insert into attendance_visits(attendance_id,visit_dt,visit_tm) 
	 values (@attendance_id, @start_date, @start_time)
	
	 select @remarks = 'issue to patient on claim # ' + convert(varchar(50),@attendance_id) + ' dispensary'
	
	 select @date_time = convert(datetime,@start_date)+ convert(datetime,@start_time)
			
	 insert into item_tran_log(tran_type_id, tax, origin_id,remarks, tariff_code_id, create_dt) 
	 values(1,0,@attendance_id, @remarks, @tariff_code_id, @date_time)
	 
				
	 set @tran_log_id = scope_identity()
							
	 update attendance set tran_log_id = @tran_log_id 
	 where attendance_id = @attendance_id
	 
	 insert into AttendanceCards
	select
		 Attendance_ID
		,Card_ID = pc.Card_ID
		,Payment_Mode_ID = pc.Payment_Mode_ID
		,Card_No = pc.Card_No
		,Start_Dt = pc.Start_Dt
		,End_Dt = pc.End_Dt
	from inserted a, Patient_Cards pc
	where a.Card_ID = pc.Card_ID
	and a.Attendance_ID not in (select Attendance_ID from AttendanceCards) 

end

GO

-- ===== SQL_TRIGGER: dbo.trg_attendance_service_delete ON Attendance_Service =====
CREATE trigger trg_attendance_service_delete
on  [dbo].[Attendance_Service] for  delete
as
begin
	declare 
		 @allow_update			bit
		,@check					int
	
		if exists(
			select 
				Attendance_Service_ID
			from deleted 
			where  dbo.get_attendance_allow_update_status(attendance_id) = 0		
		)
		begin
			raiserror ('Cannot delete Service on current attendance status.', 16, 1)
			rollback transaction
			return
		end	

		if exists(
					select
						a.attendance_service_id
					from deleted a, Service_List s,Service_Category c
					where a.Service_ID = s.Service_ID
					and s.Category_ID = c.Category_ID
					and c.Group_ID = 2
					and a.Accepted = 1
				  )
		begin
			raiserror('Cannot Delete An Accepted Service, Action Failed !!',10,1)
			rollback transaction
			return
		end
		
		delete from CashPostingTable where CashPostingID in (select CashPostingID from deleted)
end

GO

-- ===== SQL_TRIGGER: dbo.trg_attendance_service_insert ON Attendance_Service =====
CREATE trigger trg_attendance_service_insert
on Attendance_Service for insert
as
begin
	declare @tariff_code_id smallint
	
	select top 1
		@tariff_code_id = a.Tariff_Code_ID
	from attendance a, inserted i
	where a.Attendance_ID = i.Attendance_ID

	update s set
		 s.payer				= dbo.get_attendance_service_payer(s.attendance_service_id)
		,s.billing_module_id	= a.Billing_Module_ID
		,s.tariff_code_id		= a.Tariff_Code_ID
		,s.Unit_Amt				= v.Amt
		,s.Accepted				= case when s.Accepted = 1 then 1 when (select count(1) from ServiceAcceptedExemptTable where ServiceID = s.Service_ID) > 0 then 1 else (case when v.Group_ID = 2 then 0 else 1 end) end
	from attendance_service s,dbo.fn_service_list(@tariff_code_id,getdate()) v, inserted i, attendance a
	where s.Service_ID = v.Service_ID
	and s.Attendance_Service_ID = i.Attendance_Service_ID
	and s.Attendance_ID = a.Attendance_ID
end

GO

-- ===== SQL_TRIGGER: dbo.trg_attendance_service_update ON Attendance_Service =====
CREATE trigger trg_attendance_service_update
on Attendance_Service for update
as
begin

		if(update(Accepted))
		begin

			if exists(select Attendance_Service_ID from deleted where Accepted = 1)
			begin
				raiserror('Cannot Change An Accepted Service, Action Failed !!',10,1)
				rollback transaction
				return
			end

			insert CashPostingTable(PostingDate,PostingTime,PostingUser,ItemGuid,FinancialCategoryID,Debit,Credit,AttendanceID,PatientID,CardID,BillingModuleID,ReceiptID,Guid,Narration,BranchID)
			select
				 PostingDate = s.Service_Dt
				,PostingTime = convert(time, s.Create_Dt)
				,PostingUser = s.Create_By
				,ItemGuid = l.Guid
				,FinancialCategoryID = l.FinancialCategoryID
				,Debit = s.Amt
				,Credit = 0
				,AttendanceID = s.Attendance_ID
				,PatientID = a.Patient_ID
				,CardID  = a.Card_ID
				,BillingModuleID = a.Billing_Module_ID
				,ReceiptID = null
				,Guid	= s.Guid
				,Narration = upper(l.Description)
				,BranchID = s.Branch_ID
			from inserted s, Service_List l,Attendance a, Attendance_Status t
			where s.Service_ID = l.Service_ID
			and s.Attendance_ID = a.Attendance_ID
			and a.Status_ID = t.Status_ID
			and s.payer = 'P'
			and t.Has_Value = 1
			and s.Accepted = 1
			and s.Guid not in (select Guid from CashPostingTable)

			update s set 
				 s.CashPostingID  = c.CashPostingID
				,s.AcceptedBy	= system_user
				,s.DateAccepted	= getdate()
			from attendance_service s,inserted i, CashPostingTable c
			where s.Attendance_Service_ID = i.Attendance_Service_ID
			and s.Guid = c.Guid

			return
		end

		if(update(result) or update(normal) or update(remarks))
		begin

			if exists(select Attendance_Service_ID from deleted where Accepted = 0)
			begin
				raiserror('Service Unaccepted, Action Failed !!',10,1)
				rollback transaction
				return
			end

			if exists(select Menu_ID from App_Menu where Menu_ID = 38 and allow_update = 0)
			begin
				raiserror ('User Is not Allowed to Update Result/Normal/Remark of Service', 16, 1)
				rollback transaction
				return
			end
		end

		if not exists(select Attendance_Service_ID from inserted)
		begin
			return
		end
	
		update s set
			s.payer = dbo.get_attendance_service_payer(i.attendance_service_id)
		from Attendance_Service s, inserted i
		where s.Attendance_Service_ID = i.Attendance_Service_ID
		
		delete from CashPostingTable where CashPostingID in 
		(select s.CashPostingID 
			from Attendance_Service s, inserted i 
		 where s.Attendance_Service_ID = i.Attendance_Service_ID
		 and s.payer != 'P')
	
		update c set
			 c.PostingDate = s.Service_Dt
			,c.PostingTime = convert(time, s.Create_Dt)
			,c.PostingUser = s.Create_By
			,c.ItemGuid = l.Guid
			,c.FinancialCategoryID = l.FinancialCategoryID
			,c.Debit = (case when t.Has_Value = 1 then s.Amt else 0 end)
			,c.Credit = 0
			,c.AttendanceID = s.Attendance_ID
			,c.PatientID = a.Patient_ID
			,c.CardID  = a.Card_ID
			,c.BillingModuleID = a.Billing_Module_ID
			,c.Narration = upper(l.Description)
			,c.BranchID = s.Branch_ID
		from CashPostingTable c, inserted s, Service_List l, Attendance a, Attendance_Status t
		where c.CashPostingID = s.CashPostingID
		and s.Service_ID = l.Service_ID
		and s.Attendance_ID = a.Attendance_ID
		and a.Status_ID = t.Status_ID
		and s.payer = 'P' 
end

GO

-- ===== SQL_TRIGGER: dbo.trg_attendance_symptoms_notes_update ON attendance_symptoms_notes =====

create trigger trg_attendance_symptoms_notes_update
on attendance_symptoms_notes
for update
as
begin
	update attendance_symptoms_notes set
	 modify_by = system_user
	,modify_dt = getdate()
	where note_id in (select note_id from inserted)
end

GO

-- ===== SQL_TRIGGER: dbo.trg_attendance_update ON Attendance =====

create trigger trg_attendance_update
on [dbo].[Attendance] for update
as
begin

	declare 
		 @attendance_id		bigint
		,@allow_update		bit
		,@tariff_code_id	smallint
		,@payment_mode_id	int
		,@opd_ipd_id		tinyint
				
	select
		 @allow_update = s.allow_update
		,@attendance_id = a.attendance_id
	from deleted a, attendance_status s
	where a.status_id = s.status_id

	if (@allow_update = 0)
	begin
		 rollback tran
		 return
	end

	if (update(outcome_id))
	begin
		insert into outcome_log(attendance_id,outcome_id,create_dt)
		select attendance_id,outcome_id,create_dt
		from inserted
	end

	if(UPDATE(OPD_IPD_ID))
	begin
		select 
			 @opd_ipd_id		= OPD_IPD_ID
			,@payment_mode_id	= payment_mode_id
			,@attendance_id		= attendance_id
		from inserted
		
		select 
			@tariff_code_id = (case @opd_ipd_id 
								when 1 then m.OPD_Tariff_Code_ID 
								when 2 then m.IPD_Tariff_Code_ID end)
		from Payment_Modes m
		where Payment_Mode_ID = @payment_mode_id
		
		update Attendance set
			Tariff_Code_ID = @tariff_code_id
		where Attendance_ID = @attendance_id
		
		update Attendance_Service set
			Unit_Amt = dbo.branch_service_cost(Branch_ID,Service_ID,@tariff_code_id , Service_Dt)
		where Attendance_ID= @attendance_id

	end
	
	update attendance
		set last_modify_by = suser_sname()
		,last_modify_date = getdate()
		,last_modify_time = getdate()
	where attendance_id = @attendance_id
	
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_Attendance_Visits_Update_Delete ON Attendance_Visits =====


/****** Object:  Trigger [dbo].[TRG_Attendance_Visits_Update_Delete]    Script Date: 04/28/2013 16:57:54 ******/

CREATE TRIGGER [dbo].[TRG_Attendance_Visits_Update_Delete]
ON [dbo].[Attendance_Visits] FOR UPDATE, DELETE
AS
BEGIN
	DECLARE @ATTENDANCE_ID BIGINT, @ALLOW_UPDATE BIT, @VISIT_ID BIGINT, @FIRST_VISIT_ID BIGINT, @ATTENDANCE_EXIST BIT
	
	SELECT 
		 @ATTENDANCE_ID = ATTENDANCE_ID
		,@VISIT_ID = Visit_ID
	FROM DELETED
	
	SELECT 
		@ATTENDANCE_EXIST = CONVERT(BIT, COUNT(1)) 
	FROM Attendance 
	WHERE Attendance_ID = @ATTENDANCE_ID
	
	IF (@ATTENDANCE_EXIST = 0)
	BEGIN
		RETURN
	END
	
	IF (DBO.Get_Attendance_Allow_Update_Status(@ATTENDANCE_ID) = 0)
	BEGIN
		RAISERROR ('Cannot delete/Update Visit For Attendance Status.', 16, 1)
		ROLLBACK TRAN
        RETURN
	END
	
	SELECT 
		@FIRST_VISIT_ID = MIN(VISIT_ID)
	FROM
	(
	SELECT VISIT_ID = @VISIT_ID
	UNION
	SELECT 
		VISIT_ID
	FROM Attendance_Visits
	WHERE Attendance_ID = @ATTENDANCE_ID
	) V_TBL
	
	
	IF (@VISIT_ID = @FIRST_VISIT_ID)
	BEGIN
		RAISERROR ('Cannot delete/Update First Visit Record', 16, 1)
		ROLLBACK TRAN
        RETURN
	END
	
END



GO

-- ===== SQL_TRIGGER: dbo.TRG_Attendance_Vital_Episode_Update_Delete ON Attendance_Vital_Episode =====
CREATE TRIGGER [dbo].[TRG_Attendance_Vital_Episode_Update_Delete]
ON [dbo].[Attendance_Vital_Episode] FOR UPDATE, DELETE
AS
BEGIN
	DECLARE @ALLOW_UPDATE BIT
	SELECT @ALLOW_UPDATE = DBO.Get_Attendance_Allow_Update_Status(Attendance_ID) FROM DELETED
	IF (@ALLOW_UPDATE = 0)
	BEGIN
		RAISERROR ('Cannot delete/Update Episode For Attendance Status.', 16, 1)
		ROLLBACK TRAN
        RETURN
	END
END

GO

-- ===== SQL_TRIGGER: dbo.trg_charge_codes_insert ON charge_codes =====
create trigger trg_charge_codes_insert
on charge_codes for insert
as
begin
	update charge_codes set 
		[level] = f.[level]
	from charge_codes c, inserted i, dbo.fn_charge_codes_hierarchy(default) f
	where c.charge_code = i.charge_code
	and i.charge_code = f.charge_code
end

GO

-- ===== SQL_TRIGGER: dbo.trg_charge_codes_update ON charge_codes =====

create trigger trg_charge_codes_update
on charge_codes for update
as
begin
	if (update(parent_code))
	begin
		update charge_codes set 
			[level] = f.[level]
		from charge_codes c, dbo.fn_charge_codes_hierarchy(default) f
		where c.charge_code = f.charge_code
	end
end

GO

-- ===== SQL_TRIGGER: dbo.trg_inventory_add ON inventory =====

CREATE trigger trg_inventory_add
on inventory for insert
as
begin
	  declare @tbl table(id bigint identity primary key
						,warehouse_id		int			not null
						,invoice_item_id	bigint		not null
						,unique(warehouse_id, invoice_item_id))
	
	insert @tbl(warehouse_id,invoice_item_id)
	select distinct warehouse_id ,invoice_item_id from inserted

	insert inventory_batch_display(warehouse_id,invoice_item_id,product_package_id,batch_no,expiry_date,rate)
	select 
		 warehouse_id			= t.warehouse_id
		,invoice_item_id		= t.invoice_item_id
		,product_package_id		= i.product_package_id
		,batch_no				= i.part_no
		,expiry_date			= i.expiry_dt
		,rate					= i.unit_amt
	from @tbl t, Invoice_Items i
	where t.invoice_item_id = i.invoice_item_id
	and t.id not in
	 (select x.id
	  from @tbl x, inventory_batch_display d 
	  where x.warehouse_id = d.warehouse_id
	  and x.invoice_item_id = d.invoice_item_id)

	update inventory_batch_display set
		 qty = dbo.fn_inventory_batch_calc_qty_left(invoice_item_id, warehouse_id)
	  where  display_id in
	 (select d.display_id
	  from @tbl x, inventory_batch_display d 
	  where x.warehouse_id = d.warehouse_id
	  and x.invoice_item_id = d.invoice_item_id)
	  
	  
	insert CashPostingTable(PostingDate,PostingTime,PostingUser,ItemGuid
							,FinancialCategoryID,Debit,Credit,AttendanceID
							,PatientID,CardID,BillingModuleID,ReceiptID,Guid,Narration,BranchID)
	select
		 PostingDate = v.date
		,PostingTime = convert(time, v.create_date)
		,PostingUser = v.Create_By
		,ItemGuid = v.Guid
		,FinancialCategoryID = c.FinancialCategoryID
		,Debit = v.Amt
		,Credit = 0
		,AttendanceID = a.Attendance_ID
		,PatientID = a.Patient_ID
		,CardID  = a.Card_ID
		,BillingModuleID = a.Billing_Module_ID
		,ReceiptID = null
		,Guid	= v.Guid
		,Narration = upper(c.Name)
		,BranchID = w.Branch_ID
	from inserted v, Product_Packages p, Product_Types t
	,products c, Attendance a, Attendance_Status s, WareHouses w
	where v.product_package_id = p.Product_Package_ID
	and p.Product_Type_ID = t.Product_Type_ID
	and t.Product_ID = c.Product_ID
	and v.tran_log_id = a.Tran_Log_ID
	and a.Status_ID = s.Status_ID
	and v.warehouse_id = w.WareHouse_ID
	and v.payer = 'P'
	and s.Has_Value = 1
	and v.tran_type_id != 9
	and v.Guid not in (select Guid from CashPostingTable)

	insert CashPostingTable(PostingDate,PostingTime,PostingUser,ItemGuid
							,FinancialCategoryID,Debit,Credit,AttendanceID
							,PatientID,CardID,BillingModuleID,ReceiptID,Guid,Narration,BranchID)
	select
		 PostingDate = v.date
		,PostingTime = convert(time, v.create_date)
		,PostingUser = v.Create_By
		,ItemGuid = v.Guid
		,FinancialCategoryID = c.FinancialCategoryID
		,Debit = v.Amt
		,Credit = 0
		,AttendanceID = null
		,PatientID = 0
		,CardID  = null
		,BillingModuleID = 1
		,ReceiptID = null
		,Guid	= v.Guid
		,Narration = upper(c.Name)
		,BranchID = w.Branch_ID
	from inserted v, Product_Packages p, Product_Types t
	,products c, WareHouses w
	where v.product_package_id = p.Product_Package_ID
	and p.Product_Type_ID = t.Product_Type_ID
	and t.Product_ID = c.Product_ID
	and v.warehouse_id = w.WareHouse_ID
	and v.payer = 'P'
	and v.tran_type_id = 9
	and v.Guid not in (select Guid from CashPostingTable)

	
	update v set 
		v.CashPostingID  = c.CashPostingID
	from inventory v, inserted i, CashPostingTable c
	where v.detail_log_id = i.detail_log_id
	and v.Guid = c.Guid
	and v.CashPostingID is null
end

GO

-- ===== SQL_TRIGGER: dbo.trg_inventory_batch_display_add ON inventory_batch_display =====

create trigger trg_inventory_batch_display_add
on inventory_batch_display for insert
as
begin

	  declare @tbl table(id bigint identity primary key
						,warehouse_id int
						,product_package_id int
						,unique(warehouse_id,product_package_id))
	
	insert into @tbl(warehouse_id, product_package_id)
	select distinct warehouse_id,product_package_id	from inserted

	insert into inventory_product_display(warehouse_id,product_package_id)
	select
		 warehouse_id			= warehouse_id
		,product_package_id		= product_package_id
	 from @tbl
	 where id not in
	 (select id 
	  from @tbl i,inventory_product_display p
	  where i.warehouse_id = p.warehouse_id
	  and i.product_package_id = p.product_package_id)

	update inventory_product_display set
		 qty = dbo.fn_inventory_product_calc_qty_left(product_package_id, warehouse_id)
		,amt = dbo.fn_inventory_product_calc_amt_left(product_package_id, warehouse_id)
	where display_id in 
	(select
		p.display_id 
	 from @tbl i,inventory_product_display p
	 where i.warehouse_id = p.warehouse_id
	 and i.product_package_id = p.product_package_id)
end

GO

-- ===== SQL_TRIGGER: dbo.trg_inventory_batch_display_delete ON inventory_batch_display =====

create trigger trg_inventory_batch_display_delete
on inventory_batch_display for delete
as
begin
	 declare @tbl table(id bigint identity primary key
					   ,warehouse_id int
					   ,product_package_id int
					   ,unique(warehouse_id,product_package_id))
	
	insert into @tbl(warehouse_id, product_package_id)
	select distinct warehouse_id,product_package_id	from deleted

	update inventory_product_display set
		 qty = dbo.fn_inventory_product_calc_qty_left(product_package_id, warehouse_id)
		,amt = dbo.fn_inventory_product_calc_amt_left(product_package_id, warehouse_id)
	where display_id in 
	(select
		p.display_id 
	 from @tbl i,inventory_product_display p
	 where i.warehouse_id = p.warehouse_id
	 and i.product_package_id = p.product_package_id)

end

GO

-- ===== SQL_TRIGGER: dbo.trg_inventory_batch_display_update ON inventory_batch_display =====

create trigger trg_inventory_batch_display_update
on inventory_batch_display for update
as
begin
	 declare @tbl table(id bigint identity primary key
					   ,warehouse_id int
					   ,product_package_id int
					   ,unique(warehouse_id,product_package_id))
	
	insert into @tbl(warehouse_id, product_package_id)
	select distinct warehouse_id,product_package_id	from inserted

	insert into inventory_product_display(warehouse_id,product_package_id)
	select
		 warehouse_id			= warehouse_id
		,product_package_id		= product_package_id
	 from @tbl
	 where id not in
			 (select id 
			  from @tbl i,inventory_product_display p
			  where i.warehouse_id = p.warehouse_id
			  and i.product_package_id = p.product_package_id)

	update inventory_product_display set
		 qty = dbo.fn_inventory_product_calc_qty_left(product_package_id, warehouse_id)
		,amt = dbo.fn_inventory_product_calc_amt_left(product_package_id, warehouse_id)
	where display_id in 
	(select
		p.display_id 
	 from @tbl i,inventory_product_display p
	 where i.warehouse_id = p.warehouse_id
	 and i.product_package_id = p.product_package_id)

	update inventory_batch_display set
	 last_modify_by = system_user
	,last_modify_date =  getdate()
	where display_id in (select display_id from inserted)
end

GO

-- ===== SQL_TRIGGER: dbo.trg_inventory_delete ON inventory =====

CREATE trigger [dbo].[trg_inventory_delete]
on [dbo].[inventory] for delete
as
begin
	  declare @tbl table(id bigint identity primary key
						,warehouse_id		int			not null
						,invoice_item_id	bigint		not null
						,unique(warehouse_id, invoice_item_id))
	
	insert @tbl(warehouse_id,invoice_item_id)
	select distinct warehouse_id ,invoice_item_id from deleted

	update inventory_batch_display set
		 qty = dbo.fn_inventory_batch_calc_qty_left(invoice_item_id, warehouse_id)
	  where  display_id in
	 (select d.display_id
	  from @tbl x, inventory_batch_display d 
	  where x.warehouse_id = d.warehouse_id
	  and x.invoice_item_id = d.invoice_item_id)
	  
	  delete from CashPostingTable where Guid in (select Guid from deleted)
end

GO

-- ===== SQL_TRIGGER: dbo.trg_inventory_product_display_update ON inventory_product_display =====

create trigger trg_inventory_product_display_update
on inventory_product_display for update
as
begin
	update inventory_product_display set
	 last_modify_by = system_user
	,last_modify_date =  getdate()
	where display_id in (select display_id from inserted)
end

GO

-- ===== SQL_TRIGGER: dbo.Trg_Inventory_update ON inventory =====

CREATE trigger [dbo].[Trg_Inventory_update]
on [dbo].[inventory] for update
as
begin
	  declare @tbl table(id bigint identity primary key
						,warehouse_id		int			not null
						,invoice_item_id	bigint		not null
						,unique(warehouse_id, invoice_item_id))

	insert @tbl(warehouse_id,invoice_item_id)
	select distinct warehouse_id ,invoice_item_id from inserted

	insert inventory_batch_display(warehouse_id,invoice_item_id,product_package_id,batch_no,expiry_date,rate)
	select 
		 warehouse_id			= t.warehouse_id
		,invoice_item_id		= t.invoice_item_id
		,product_package_id		= i.product_package_id
		,batch_no				= i.part_no
		,expiry_date			= i.expiry_dt
		,rate					= i.unit_amt
	from @tbl t, Invoice_Items i
	where t.invoice_item_id = i.invoice_item_id
	and t.id not in
	 (select x.id
	  from @tbl x, inventory_batch_display d 
	  where x.warehouse_id = d.warehouse_id
	  and x.invoice_item_id = d.invoice_item_id)

	 update inventory_batch_display set
		 qty = dbo.fn_inventory_batch_calc_qty_left(invoice_item_id, warehouse_id)
	  where  display_id in
	 (select d.display_id
	  from @tbl x, inventory_batch_display d 
	  where x.warehouse_id = d.warehouse_id
	  and x.invoice_item_id = d.invoice_item_id)

	 update x set
		 x.PostingDate = v.date
		,x.PostingTime = convert(time, v.create_date)
		,x.PostingUser = v.Create_By
		,x.ItemGuid = v.Guid
		,x.FinancialCategoryID = c.FinancialCategoryID
		,x.Debit = (case when s.Has_Value = 1 then v.amt else 0 end)
		,x.Credit = 0
		,x.AttendanceID = a.Attendance_ID
		,x.PatientID = a.Patient_ID
		,x.CardID  = a.Card_ID
		,x.BillingModuleID = a.Billing_Module_ID
		,x.Narration = upper(c.Name)
		,x.BranchID	= w.Branch_ID
	from CashPostingTable	x
		,inserted			v
		,Product_Packages	p
		,Product_Types		t
		,products			c
		,Attendance			a
		,Attendance_Status  s
		,WareHouses			w
	where x.Guid = v.Guid
	and v.product_package_id = p.Product_Package_ID
	and p.Product_Type_ID = t.Product_Type_ID
	and t.Product_ID = c.Product_ID
	and v.tran_log_id = a.Tran_Log_ID
	and a.Status_ID	= s.Status_ID
	and v.tran_type_id != 9
	and v.warehouse_id = w.WareHouse_ID
	
	 update x set
		 x.PostingDate = v.date
		,x.PostingTime = convert(time, v.create_date)
		,x.PostingUser = v.Create_By
		,x.ItemGuid = v.Guid
		,x.FinancialCategoryID = c.FinancialCategoryID
		,x.Debit = v.amt
		,x.Credit = 0
		,x.AttendanceID = null
		,x.PatientID = 0
		,x.CardID  = null
		,x.BillingModuleID = 1
		,x.Narration = upper(c.Name)
		,x.BranchID	= w.Branch_ID
	from CashPostingTable	x
		,inserted			v
		,Product_Packages	p
		,Product_Types		t
		,products			c
		,WareHouses			w
	where x.Guid = v.Guid
	and v.product_package_id = p.Product_Package_ID
	and p.Product_Type_ID = t.Product_Type_ID
	and t.Product_ID = c.Product_ID
	and v.tran_type_id = 9
	and v.warehouse_id = w.WareHouse_ID
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_INVOCE_ITEMS_INSERT ON Invoice_Items =====

CREATE TRIGGER [dbo].[TRG_INVOCE_ITEMS_INSERT]
ON [dbo].[Invoice_Items]
FOR INSERT
AS
BEGIN
	DECLARE @IS_INVOICE_ITEM BIT, @ALLOW_UPDATE BIT 
	
	SELECT 
		 @ALLOW_UPDATE = Allow_Update
		,@IS_INVOICE_ITEM = Is_Invoice_Item 
	FROM inserted
	

	
	IF ((@ALLOW_UPDATE = 0) AND (@IS_INVOICE_ITEM = 1))
	BEGIN
		RAISERROR('Status does not permit INSERT!!!',16,1)
		ROLLBACK TRAN
		RETURN 
	END
	
	INSERT INTO Item_Detail_Log(Tran_Log_ID, Origin_ID, Remarks)
			SELECT Tran_Log_ID, I.Invoice_Item_ID, 'INVOICE_ITEM' 
	FROM inserted I
	
	UPDATE Invoice_Items
		SET Detail_Log_ID = SCOPE_IDENTITY()
	WHERE Invoice_Item_ID IN (SELECT Invoice_Item_ID FROM inserted)
END

GO

-- ===== SQL_TRIGGER: dbo.TRG_INVOICE_INSERT ON Invoice =====
CREATE TRIGGER [dbo].[TRG_INVOICE_INSERT]
ON [dbo].[Invoice]
FOR INSERT AS
BEGIN
	INSERT INTO Item_Tran_Log(Tran_Type_ID, Origin_ID, Tax, Remarks)
					SELECT 2, Invoice_ID, Tax_Percent, CONVERT(VARCHAR(100),'Purchased from ' + S.Name)
					FROM inserted I, Suppliers S
					WHERE I.Supplier_ID =  S.Supplier_ID
					
	UPDATE Invoice SET Tran_Log_ID = SCOPE_IDENTITY()
	WHERE Invoice_ID IN (SELECT Invoice_ID FROM inserted)
END

GO

-- ===== SQL_TRIGGER: dbo.trg_invoice_items_update ON Invoice_Items =====

create trigger [dbo].[trg_invoice_items_update]
on [dbo].[invoice_items]
for update 
as
begin
	declare @is_invoice_item bit, @allow_update bit 
	
	select 
		 @allow_update = allow_update
		,@is_invoice_item = is_invoice_item 
	from inserted
	

	
	if ((@allow_update = 0) and (@is_invoice_item = 1))
	begin
		raiserror('status does not permit update!!!',16,1)
		rollback tran
		return 
	end

end

GO

-- ===== SQL_TRIGGER: dbo.TRG_INVOICE_UPDATE ON Invoice =====
create trigger [dbo].[TRG_INVOICE_UPDATE]
on [dbo].[Invoice] 
for update as
begin
	if update(status_id)
	begin
			declare @status_id smallint, @invoice_id bigint, @create_by varchar(200),@allow_update bit	
			 
			 select 
				 @invoice_id = invoice_id
				,@status_id = status_id
				,@create_by = create_by
				,@allow_update = allow_update
			 from inserted
			
			if(@status_id = 1)
			begin
				if (@create_by = suser_sname())
				begin
					raiserror('same user cannot create and approve',16,1)
					rollback tran
					return
				end
			
			/*Delete Similar Items */
			delete from inventory where detail_log_id in (select detail_log_id from Invoice_Items where invoice_id = @invoice_id)

			/* insert New items to Inventory */
			insert into inventory
			(
				 detail_log_id
				,[date]
				,warehouse_id
				,invoice_item_id
				,product_package_id
				,qty
				,rate
				,effect
				,tran_type_id
				,description
				,tran_log_id
				,create_by
				,create_date
			)
			select
				 detail_log_id		= i.detail_log_id
				,[date]				= convert(date, i.create_dt)
				,warehouse_id		= i.warehouse_id
				,invoice_item_id	= i.invoice_item_id
				,product_package_id	= i.product_package_id
				,qty				= i.qty
				,rate				= i.unit_amt
				,effect				= t.value
				,tran_type_id		= t.tran_type_id
				,description		= convert(varchar(500),'Purchased From ' + sp.Name + ' On Invoice# ' + v.invoice_no )
				,tran_log_id		= i.tran_log_id
				,create_by			= i.create_by
				,create_date		= i.create_dt
			from invoice_items i, invoice v, invoice_status s, item_tran_log l, tran_types t, Suppliers sp
			where i.invoice_id = v.invoice_id
			and v.status_id = s.status_id
			and i.tran_log_id = l.tran_log_id
			and l.tran_type_id = t.tran_type_id
			and v.supplier_id = sp.supplier_id
			and v.invoice_id = @invoice_id
			and s.get_value = 1
			-------------------------------
				update invoice set 
					approved_by = suser_sname()
				   ,approved_dt = getdate() 
				where invoice_id = @invoice_id	
			end
			
			update item_tran_log 
			set status_id = (select tran_status_id from invoice_status where status_id = @status_id)
			where tran_log_id in (select tran_log_id from inserted)
			
			return 
		
	end
	
	
	if (@allow_update = 0)
	begin
		raiserror('status does not permit update!!!',16,1)
		rollback tran
		return 
	end
	
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_Item_Tran_Details_2_DELETE ON Item_Tran_Details_2 =====

CREATE trigger TRG_Item_Tran_Details_2_DELETE
on [dbo].[Item_Tran_Details_2]
for delete
as
begin
	declare @allow_update bit, @detail_log_id bigint
	
	select 
		@allow_update = allow_update, @detail_log_id = detail_log_id 
	from deleted

	 if (@allow_update = 0)
	 begin
		raiserror('status of transaction does not permit deletion, action denied !!!',16,1)
		rollback tran
		return
	 end
	 
	 delete from Attendance_Service where Guid in (select Guid from deleted)

	 delete from item_detail_log where detail_log_id = @detail_log_id

end

GO

-- ===== SQL_TRIGGER: dbo.TRG_Item_Tran_Details_2_INSERT ON Item_Tran_Details_2 =====

CREATE trigger TRG_Item_Tran_Details_2_INSERT
on Item_Tran_Details_2
for insert
as
begin
	declare @detail_log_id bigint, @tran_type_id int

	select top 1
		@tran_type_id = l.Tran_Type_ID
	from inserted i, item_tran_log l
	where i.Tran_Log_ID = l.Tran_Log_ID

	insert item_detail_log(tran_log_id, origin_id, remarks)
	select 
		 tran_log_id = Tran_Log_ID
		,id = ID
		,remarks = 'item_tran_details_2' 
	from inserted
	
	
	set @detail_log_id = scope_identity()

	update item_tran_details_2
		set detail_log_id = @detail_log_id
	where id in (select id from inserted)

	delete from inventory where detail_log_id = @detail_log_id

	if (@tran_type_id = 9)
	begin
		insert inventory
			(
				 detail_log_id
				,[date]
				,warehouse_id
				,invoice_item_id
				,product_package_id
				,qty
				,rate
				,effect
				,tran_type_id
				,description
				,tran_log_id
				,create_by
				,create_date
				,payer
				,usage
				,physician_id
				,RequestDateTime
				,Guid
			)
			select
				 detail_log_id		= td.detail_log_id
				,[date]				= convert(date, td.Issue_Dt)
				,warehouse_id		= td.warehouse_id
				,invoice_item_id	= td.invoice_item_id
				,product_package_id	= i.product_package_id
				,qty				= td.qty
				,rate				= td.Unit_Amt
				,effect				= t.value
				,tran_type_id		= t.tran_type_id
				,description		= 'Walk In Customer POS Purchase # :' + convert(varchar(20), td.tran_log_id)
				,tran_log_id		= td.tran_log_id
				,create_by			= td.create_by
				,create_date		= td.create_dt
				,payer				= 'P'
				,usage				= td.usage
				,physician_id		= td.physician_id
				,RequestDateTime	= td.RequestDateTime
				,Guid				= td.Guid
			from Item_Tran_Details_2 td
				,invoice_items		i
				,item_tran_log		l
				,item_detail_log	dl
				,tran_types			t
				,Product_Packages	pp
			where td.invoice_item_id = i.invoice_item_id
			and td.detail_log_id = dl.detail_log_id
			and dl.tran_log_id = l.tran_log_id
			and i.Product_Package_ID = pp.Product_Package_ID
			and l.tran_type_id = t.tran_type_id
			and td.detail_log_id = @detail_log_id
	end

	if (@tran_type_id ! = 9)
	begin
	insert inventory
		(detail_log_id,[date],warehouse_id,invoice_item_id,product_package_id,qty,rate,effect,tran_type_id
		,description,tran_log_id,create_by,create_date,payer,usage,physician_id,RequestDateTime,Guid)
		select
			 detail_log_id		= td.detail_log_id
			,[date]				= convert(date, td.Issue_Dt)
			,warehouse_id		= td.warehouse_id
			,invoice_item_id	= td.invoice_item_id
			,product_package_id	= i.product_package_id
			,qty				= td.qty
			,rate				= td.Unit_Amt
			,effect				= t.value
			,tran_type_id		= t.tran_type_id
			,description		= convert(varchar(500),'Sold to ' + p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name + ' (Folder#: ' + p.folder_no + ') On ' + b.name + ' ClaimID#: ' + convert(varchar(50),a.attendance_id))
			,tran_log_id		= td.tran_log_id
			,create_by			= td.create_by
			,create_date		= td.create_dt
			--,Payer				= dbo.get_product_payer(a.attendance_id, pp.product_type_id)
			,Payer				= td.Payer
			,usage				= td.usage
			,physician_id		= td.physician_id
			,RequestDateTime	= td.RequestDateTime
			,Guid				= td.Guid
		from Item_Tran_Details_2 td, invoice_items i, item_tran_log l, tran_status ls
		,item_detail_log dl, tran_types t, Attendance a, patients p, billing_modules b
		, Product_Packages pp
		where td.invoice_item_id = i.invoice_item_id
		and td.detail_log_id = dl.detail_log_id
		and dl.tran_log_id = l.tran_log_id
		and i.Product_Package_ID = pp.Product_Package_ID
		and l.status_id = ls.status_id
		and l.tran_type_id = t.tran_type_id
		and a.tran_log_id  = l.tran_log_id
		and a.patient_id = p.patient_id
		and a.drug_billing_module_id = b.billing_module_id
		and td.detail_log_id = @detail_log_id
	end
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_Item_Tran_Details_2_UPDATE ON Item_Tran_Details_2 =====

CREATE trigger TRG_Item_Tran_Details_2_UPDATE
on Item_Tran_Details_2
for update
as
begin

	declare @allow_update bit, @qty_left int, @detail_log_id bigint, @tran_type_id int

	select 
		 @allow_update = i.allow_update
		,@qty_left = i.invoice_item_qty_left
		,@detail_log_id = i.detail_log_id
		,@tran_type_id = l.Tran_Type_ID
	from inserted i, Item_Tran_Log l
	where i.Tran_Log_ID = l.Tran_Log_ID
	 
	 if (@allow_update = 0)
	 begin
		raiserror('status of transaction does not permit update, action denied !!!',16,1)
		rollback tran
		return
	 end
	 
	if (update(create_by) or update(create_dt) or update(warehouse_id))
	begin
		raiserror('cannot update column value, action denied !!!', 16, 1)
		rollback tran
		return
	end

	if(@qty_left < 0)
	begin
		raiserror('qty in stock exceeded !!!', 16, 1)
		rollback tran
		return
	end

		update v set
			 v.[date]			= convert(date, td.Issue_Dt)
			,v.warehouse_id		= td.warehouse_id
			,v.invoice_item_id	= td.invoice_item_id
			,v.product_package_id	= i.product_package_id
			,v.qty				= td.qty
			,v.rate				= td.Unit_Amt
			,v.effect			= t.value
			,v.tran_type_id		= t.tran_type_id
			,v.description		= convert(varchar(500),'Sold to ' + p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name + ' (Folder#: ' + p.folder_no + ') On ' + b.name + ' ClaimID#: ' + convert(varchar(50),a.attendance_id))
			,v.tran_log_id		= td.tran_log_id
			,v.create_by		= td.create_by
			,v.create_date		= td.create_dt
			--,Payer				= dbo.get_product_payer(a.attendance_id, pp.product_type_id)
			,v.payer			= td.Payer
			,v.usage			= td.usage
			,v.physician_id		= td.physician_id
		from inventory				v
			,inserted				td
			,invoice_items			i
			,item_tran_log			l
			,tran_status			ls
			,item_detail_log		dl
			,tran_types				t
			,Attendance				a
			,patients				p
			,billing_modules		b
			,Product_Packages		pp
		where v.detail_log_id = td.Detail_Log_ID
		and td.invoice_item_id = i.invoice_item_id
		and td.detail_log_id = dl.detail_log_id
		and dl.tran_log_id = l.tran_log_id
		and i.Product_Package_ID = pp.Product_Package_ID
		and l.status_id = ls.status_id
		and l.tran_type_id = t.tran_type_id
		and a.tran_log_id  = l.tran_log_id
		and a.patient_id = p.patient_id
		and a.drug_billing_module_id = b.billing_module_id
		and l.Tran_Type_ID != 9


		update v set
			 v.[date]			= convert(date, td.Issue_Dt)
			,v.warehouse_id		= td.warehouse_id
			,v.invoice_item_id	= td.invoice_item_id
			,v.product_package_id	= i.product_package_id
			,v.qty				= td.qty
			,v.rate				= td.Unit_Amt
			,v.effect			= t.value
			,v.tran_type_id		= t.tran_type_id
			,v.description		= 'Walk In Customer POS Purchase # :' + convert(varchar(20), td.tran_log_id)
			,v.tran_log_id		= td.tran_log_id
			,v.create_by		= td.create_by
			,v.create_date		= td.create_dt
			,v.payer			= 'P'
			,v.usage			= td.usage
			,v.physician_id		= td.physician_id
		from inventory				v
			,inserted				td
			,invoice_items			i
			,item_tran_log			l
			,item_detail_log		dl
			,tran_types				t
			,Product_Packages		pp
		where v.detail_log_id  = td.Detail_Log_ID
		and td.invoice_item_id = i.invoice_item_id
		and td.detail_log_id = dl.detail_log_id
		and dl.tran_log_id = l.tran_log_id
		and i.Product_Package_ID = pp.Product_Package_ID
		and l.tran_type_id = t.tran_type_id
		and l.Tran_Type_ID = 9			
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_Item_Tran_Details_3_INSERT ON Item_Tran_Details_3 =====

----------------update item_tran_details3_trigger for Inser-------------
CREATE trigger [dbo].[trg_item_tran_details_3_insert]
on [dbo].[item_tran_details_3]
for insert
as
begin
declare @tran_log_id bigint, @detail_log_id bigint, @dest_detail_log_id bigint

	insert into item_tran_log(tran_type_id, origin_id, tax, remarks)
					select 
						 6
						,id
						,0
						,convert(varchar(100),'converted to ' + p.description)
					from inserted i, product_packages pp, packages p
					where i.dest_product_package_id = pp.product_package_id
					and pp.package_id = p.package_id
					
	select @tran_log_id = scope_identity()
					
	insert into item_detail_log(tran_log_id, origin_id, remarks)
	select @tran_log_id, id, 'item_tran_details_3' from inserted
	
	select @detail_log_id  =  scope_identity()

	update item_tran_details_3
		set tran_log_id = @tran_log_id, detail_log_id = scope_identity()
	where id in (select id from inserted)

	delete from inventory where detail_log_id  in (select detail_log_id from item_detail_log where tran_log_id = @tran_log_id)

		insert into inventory
		(
			 detail_log_id
			,[date]
			,warehouse_id
			,invoice_item_id
			,product_package_id
			,qty
			,rate
			,effect
			,tran_type_id
			,description
			,tran_log_id
			,create_by
			,create_date
		)
		select
			 detail_log_id		= td.detail_log_id
			,[date]				= convert(date, td.create_dt)
			,warehouse_id		= td.warehouse_id
			,invoice_item_id	= td.invoice_item_id
			,product_package_id	= i.product_package_id
			,qty				= td.qty
			,rate				= i.unit_amt
			,effect				= t.value
			,tran_type_id		= t.tran_type_id
			,description		= convert(varchar(500),t.description )
			,tran_log_id		= td.tran_log_id
			,create_by			= td.create_by
			,create_date		= td.create_dt
		from item_tran_details_3 td, invoice_items i, invoice v, item_tran_log l, tran_status ls
		,item_detail_log dl,tran_types t
		where td.invoice_item_id = i.invoice_item_id
		and td.detail_log_id = dl.detail_log_id
		and dl.tran_log_id = l.tran_log_id
		and l.status_id = ls.status_id
		and l.tran_type_id = t.tran_type_id 
		and i.invoice_id = v.invoice_id
		and l.tran_log_id = @tran_log_id


		insert into inventory
		(
			 detail_log_id
			,[date]
			,warehouse_id
			,invoice_item_id
			,product_package_id
			,qty
			,rate
			,effect
			,tran_type_id
			,description
			,tran_log_id
			,create_by
			,create_date
		)
		select
			 detail_log_id		= td.dest_detail_log_id
			,[date]				= convert(date, td.create_dt)
			,warehouse_id		= td.warehouse_id
			,invoice_item_id	= td.dest_invoice_item_id
			,product_package_id	= td.dest_product_package_id
			,qty				= td.dest_qty
			,rate				= td.dest_unit_amt
			,effect				= t.value
			,tran_type_id		= t.tran_type_id
			,description		= convert(varchar(500),t.description )
			,tran_log_id		= td.dest_tran_log_id
			,create_by			= td.create_by
			,create_date		= td.create_dt
		from item_tran_details_3 td, invoice_items i, item_tran_log l, tran_status ls,item_detail_log dl,tran_types t
		where td.dest_invoice_item_id = i.invoice_item_id
		and td.dest_detail_log_id = dl.detail_log_id
		and dl.tran_log_id = l.tran_log_id
		and l.status_id = ls.status_id
		and l.tran_type_id = t.tran_type_id 
		and l.tran_log_id = @tran_log_id
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_Item_Tran_Details_DELETE ON Item_Tran_Details =====

create trigger [dbo].[TRG_Item_Tran_Details_DELETE]
on [dbo].[Item_Tran_Details]
for delete
as
begin
	declare @allow_update bit, @detail_log_id bigint
	
	select 
		@allow_update = allow_update, @detail_log_id = detail_log_id 
	from deleted

	 if (@allow_update = 0)
	 begin
		raiserror('status of transaction does not permit deletion, action denied !!!',16,1)
		rollback tran
		return
	 end
	 
	 delete from item_detail_log
	 where detail_log_id  in(select detail_log_id from deleted)

end


GO

-- ===== SQL_TRIGGER: dbo.TRG_Item_Tran_Details_INSERT ON Item_Tran_Details =====
----------------update item_tran_details_triggers for Insert-------------
CREATE trigger [dbo].[TRG_Item_Tran_Details_INSERT]
on [dbo].[Item_Tran_Details] for insert
as
begin
	declare @tbl table  (origin_id bigint not null primary key
						,tran_log_id bigint not null
						,detail_log_id bigint null
						,remarks varchar(300) null)

	
	insert into @tbl (tran_log_id,origin_id, remarks)
	select 
		tran_log_id, id, 'item_tran_details' 
	from inserted

	insert into item_detail_log(tran_log_id, origin_id, remarks)
	select  tran_log_id,origin_id,remarks  from @tbl
	
	update @tbl 
		set detail_log_id = d.detail_log_id
	from item_detail_log d,  @tbl i
	where d.Tran_Log_ID = i.Tran_Log_ID
	and d.Origin_ID = i.origin_id


	update Item_Tran_Details 
		set Detail_Log_ID = i.detail_log_id
	from Item_Tran_Details d, @tbl i
	where d.ID = i.origin_id

	delete from inventory where detail_log_id in (select detail_log_id from @tbl)


		insert into inventory
		(
			 detail_log_id
			,[date]
			,warehouse_id
			,invoice_item_id
			,product_package_id
			,qty
			,rate
			,effect
			,tran_type_id
			,description
			,tran_log_id
			,create_by
			,create_date
		)
		select
			 detail_log_id		= td.detail_log_id
			,[date]				= convert(date, td.create_dt)
			,warehouse_id		= td.warehouse_id
			,invoice_item_id	= td.invoice_item_id
			,product_package_id	= i.product_package_id
			,qty				= td.qty
			,rate				= i.unit_amt
			,effect				= t.value
			,tran_type_id		= t.tran_type_id
			,description		= convert(varchar(500),t.description )
			,tran_log_id		= td.tran_log_id
			,create_by			= td.create_by
			,create_date		= td.create_dt
		from item_tran_details td, invoice_items i
		, invoice v, item_tran_log l, tran_status ls
		,item_detail_log dl,tran_types t, @tbl b
		where td.invoice_item_id = i.invoice_item_id
		and td.detail_log_id = dl.detail_log_id
		and dl.tran_log_id = l.tran_log_id
		and l.status_id = ls.status_id
		and l.tran_type_id = t.tran_type_id 
		and i.invoice_id = v.invoice_id
		and td.detail_log_id = b.detail_log_id
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_Item_Tran_Details_UPDATE ON Item_Tran_Details =====
----------------update item_tran_details_triggers for Update-------------
CREATE trigger [dbo].[TRG_Item_Tran_Details_UPDATE]
on [dbo].[Item_Tran_Details]
for update
as
begin

	declare @allow_update bit, @qty_left int, @detail_log_id bigint
	--declare @tbl table(id bigint not null primary key, qty_left int, detail_log_id bigint not null)

	select 
		 @allow_update	= allow_update
		,@qty_left		= invoice_item_qty_left
		,@detail_log_id = detail_log_id
	from inserted
	 
	 if (@allow_update = 0)
	 begin
		raiserror('status of transaction does not permit update, action denied !!!',16,1)
		rollback tran
		return
	 end
	 
	if (update(create_by) or update(create_dt) or update(warehouse_id))
	begin
		raiserror('cannot update column value, action denied !!!', 16, 1)
		rollback tran
		return
	end
	
	if(@qty_left < 0)
	begin
		raiserror('qty in stock exceeded !!!', 16, 1)
		rollback tran
		return
	end

	delete from inventory where detail_log_id in (select detail_log_id from inserted)

		insert into inventory
		(
			 detail_log_id
			,[date]
			,warehouse_id
			,invoice_item_id
			,product_package_id
			,qty
			,rate
			,effect
			,tran_type_id
			,description
			,tran_log_id
			,create_by
			,create_date
		)
		select
			 detail_log_id		= td.detail_log_id
			,[date]				= convert(date, td.create_dt)
			,warehouse_id		= td.warehouse_id
			,invoice_item_id	= td.invoice_item_id
			,product_package_id	= i.product_package_id
			,qty				= td.qty
			,rate				= i.unit_amt
			,effect				= t.value
			,tran_type_id		= t.tran_type_id
			,description		= convert(varchar(500),t.description )
			,tran_log_id		= td.tran_log_id
			,create_by			= td.create_by
			,create_date		= td.create_dt
		from item_tran_details td, invoice_items i, invoice v, item_tran_log l, tran_status ls
		,item_detail_log dl,tran_types t, inserted ins
		where td.invoice_item_id = i.invoice_item_id
		and td.detail_log_id = dl.detail_log_id
		and dl.tran_log_id = l.tran_log_id
		and l.status_id = ls.status_id
		and l.tran_type_id = t.tran_type_id 
		and i.invoice_id = v.invoice_id
		and td.detail_log_id = ins.Detail_Log_ID
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_ITEM_TRANSFER_INSERT ON Item_Transfer =====

CREATE TRIGGER [dbo].[TRG_ITEM_TRANSFER_INSERT]
ON [dbo].[Item_Transfer]
FOR INSERT AS
BEGIN
	INSERT INTO Item_Tran_Log(Tran_Type_ID, Origin_ID, Tax, Remarks)
					SELECT 
						 3
						,Transfer_ID
						,0
						,CONVERT(VARCHAR(100),'Transfer to ' + W.Name)
					FROM inserted I, WareHouses W
					WHERE I.Dest_WareHouse_ID = W.WareHouse_ID
					
	UPDATE Item_Transfer SET Tran_Log_ID = SCOPE_IDENTITY()
	WHERE Transfer_ID IN (SELECT Transfer_ID FROM inserted)
	
	INSERT INTO Item_Tran_Log(Tran_Type_ID, Origin_ID, Tax, Remarks)
					SELECT 
						4
						,Transfer_ID
						,0
						,CONVERT(VARCHAR(100),'Transfer from ' + W.Name)
					FROM inserted I, WareHouses W
					WHERE I.WareHouse_ID = W.WareHouse_ID
					
	UPDATE Item_Transfer SET Dest_Tran_Log_ID = SCOPE_IDENTITY()
	WHERE Transfer_ID IN (SELECT Transfer_ID FROM inserted)
	
	INSERT INTO Tran_Log_Map(Tran_Log_ID, Map_Tran_Log_ID)
		SELECT Tran_Log_ID, Dest_Tran_Log_ID 
		FROM Item_Transfer 
		WHERE Transfer_ID IN (SELECT Transfer_ID FROM inserted)
		
	UPDATE Item_Transfer SET Is_New = 0 WHERE Transfer_ID IN (SELECT Transfer_ID FROM inserted)
END


GO

-- ===== SQL_TRIGGER: dbo.TRG_ITEM_TRANSFER_UPDATE ON Item_Transfer =====

CREATE TRIGGER TRG_ITEM_TRANSFER_UPDATE
ON ITEM_TRANSFER
FOR UPDATE AS
BEGIN
DECLARE 
	 @CAN_UPDATE BIT, @TRANSFER_ID BIGINT, @ERROR_ID INT, @QTY INT, @ERR_MSG VARCHAR(100)
	,@SOURCE_WAREHOUSE_ID INT, @DEST_WAREHOUSE_ID INT, @CUR_WAREHOUSE_ID INT
	,@NEW_STATUS_ID SMALLINT, @OLD_STATUS_ID SMALLINT
	,@NEXT_STATUS_ID SMALLINT, @BACK_STATUS_ID SMALLINT
	,@SOURCE_TRAN_STATUS_ID SMALLINT, @DEST_TRAN_STATUS_ID SMALLINT
	,@SOURCE_TRAN_LOG_ID BIGINT, @DEST_TRAN_LOG_ID BIGINT, @IS_NEW BIT
	
		SELECT @OLD_STATUS_ID =  Status_ID FROM deleted

		SELECT 
			 @TRANSFER_ID =  TRANSFER_ID
			,@NEW_STATUS_ID =  Status_ID 
			,@SOURCE_WAREHOUSE_ID = WareHouse_ID
			,@DEST_WAREHOUSE_ID = Dest_WareHouse_ID
			,@SOURCE_TRAN_LOG_ID = Tran_Log_ID
			,@DEST_TRAN_LOG_ID = Dest_Tran_Log_ID
			,@CUR_WAREHOUSE_ID = DBO.My_WareHouse_ID()
			,@IS_NEW = Is_New
		FROM inserted
	

		
		SELECT 
			 @NEXT_STATUS_ID = ISNULL(Next_Status_ID,0)
			,@BACK_STATUS_ID = ISNULL(Back_Status_ID,0)
		FROM Item_Transfer_Status 
		WHERE Status_ID = @OLD_STATUS_ID

		SELECT 
			 @Source_Tran_Status_ID = Source_Tran_Status
			,@Dest_Tran_Status_ID = Dest_Tran_Status
		FROM Item_Transfer_Status 
		WHERE Status_ID = @NEW_STATUS_ID

	
		SELECT 
			@QTY = QTY 
		FROM Item_Tran_Log 
		WHERE Tran_Log_ID = @SOURCE_TRAN_LOG_ID

		IF (@CUR_WAREHOUSE_ID = @SOURCE_WAREHOUSE_ID)
		BEGIN
			SELECT 
				@CAN_UPDATE = Allow_Source_Update 
			FROM Item_Transfer_Status 
			WHERE Status_ID = @OLD_STATUS_ID
		END
	
		IF (@CUR_WAREHOUSE_ID = @DEST_WAREHOUSE_ID)
		BEGIN
			SELECT 
				@CAN_UPDATE = Allow_Dest_Update 
			FROM Item_Transfer_Status 
			WHERE Status_ID = @OLD_STATUS_ID
		END	
		
		IF (UPDATE(IS_NEW))
		BEGIN
			SELECT @IS_NEW  = Is_New FROM deleted
				
			IF (@IS_NEW = 0)
			BEGIN
				RAISERROR('Cannot Update this Column',16,1)
				ROLLBACK TRAN
				RETURN
			END
			
			RETURN
		END

		IF (@IS_NEW = 1)
		BEGIN
			RETURN
		END
		
		IF (UPDATE(STATUS_ID))
		BEGIN
			IF (@CAN_UPDATE = 0)
			BEGIN
				RAISERROR('Cannot Update at this Status',16,1)
				ROLLBACK TRAN
				RETURN
			END
		END



		IF (UPDATE(CREATE_DT)OR UPDATE(CREATE_BY))
		BEGIN
				RAISERROR('Cannot Update Column',16,1)
				ROLLBACK TRAN
				RETURN
		END
			

		IF (@NEW_STATUS_ID NOT IN(@NEXT_STATUS_ID, @BACK_STATUS_ID))
		BEGIN
		--SELECT @ERR_MSG = CONVERT(VARCHAR(50), @BACK_STATUS_ID)
			RAISERROR('Status is outside Expected',16,1)
			ROLLBACK TRAN
			RETURN
		END
		
		IF (@NEW_STATUS_ID  = 6)
		BEGIN	
			IF (@QTY = 0)
			BEGIN
				RAISERROR('Cannot Update Status When Qty is 0',16,1)
				ROLLBACK TRAN
				RETURN
		END
		
		UPDATE Item_Tran_Log
		SET Status_ID = 2
		WHERE Tran_Log_ID = @DEST_TRAN_LOG_ID
		
			EXEC SP_REGISTER_INWARD_TRANSFER @TRANSFER_ID, @ERROR_ID OUTPUT
			
			 IF (@ERROR_ID = 0)
			 BEGIN

				 UPDATE ITEM_TRANSFER
				 SET Receive_By = SUSER_SNAME()
				 ,Receive_Dt = GETDATE()
				 ,Status_ID = 1
				 WHERE Transfer_ID = @TRANSFER_ID
				 
				 UPDATE Item_Tran_Log
				 SET Status_ID = 1
				 WHERE Tran_Log_ID = @SOURCE_TRAN_LOG_ID
				 
				 UPDATE Item_Tran_Log
				 SET Status_ID = 1
				 WHERE Tran_Log_ID = @DEST_TRAN_LOG_ID
				 
				 RETURN
			 END
		END

		IF (@NEW_STATUS_ID ! = 6)
		BEGIN
				 UPDATE Item_Tran_Log
				 SET Status_ID = @SOURCE_TRAN_STATUS_ID
				 WHERE Tran_Log_ID = @SOURCE_TRAN_LOG_ID
				 
				 UPDATE Item_Tran_Log
				 SET Status_ID = @DEST_TRAN_STATUS_ID
				 WHERE Tran_Log_ID = @DEST_TRAN_LOG_ID
			RETURN
		END
END

GO

-- ===== SQL_TRIGGER: dbo.trg_patient_Cards_Insert ON Patient_Cards =====
CREATE trigger [dbo].[trg_patient_Cards_Insert]
on [dbo].[Patient_Cards] for insert
as
begin
		declare @Count int
		
		select 
			@Count = count(1)
		from inserted
		where Payment_Mode_ID = 2
		and len(Card_No) < 8
		
		if (@Count > 0)
		begin
			raiserror('NHIS Card# Should not be less than 8 characters',16,1)
			rollback tran
		end
		
		--select 
		--	@Count = count(1)
		--from inserted
		--where Payment_Mode_ID = 2
		--and len(Card_No) > 9
		
		--if (@Count > 0)
		--begin
		--	raiserror('NHIS Card# Should not be greater than 9 characters',16,1)
		--	rollback tran
		--end
		
		--select 
		--	@Count = count(1)
		--from inserted c, Patients p
		--where c.Patient_ID = p.Patient_ID
		--and c.Payment_Mode_ID = 2
		--and len(Card_No) = 9
		--and datediff(day,p.birth_dt,getdate()) > 90
		
		--if (@Count > 0)
		--begin
		--	raiserror('AGE of NHIS Card Holder Should between 0-90 days to Qualify for 9 Characters',16,1)
		--	rollback tran
		--end


		--select 
		--	@Count = count(1)
		--from inserted c, Patients p
		--where c.Patient_ID = p.Patient_ID
		--and c.Payment_Mode_ID = 2
		--and len(Card_No) = 8
		--and datediff(day,p.birth_dt,getdate()) <= 90
		
		--if (@Count > 0)
		--begin
		--	raiserror('AGE of NHIS Card Holder Should be above 90 days to Qualify for 8 Characters',16,1)
		--	rollback tran
		--end
		
end

GO

-- ===== SQL_TRIGGER: dbo.trg_patient_Cards_update ON Patient_Cards =====


CREATE trigger [dbo].[trg_patient_Cards_update]
on [dbo].[Patient_Cards] for update
as
begin
	declare @flag int, @Count int

	if(update(Card_No))
		begin
			select 
				@Count = count(1)
			from inserted
			where Payment_Mode_ID = 2
			and len(Card_No) < 8
			
			if (@Count > 0)
			begin
				raiserror('NHIS Card# Should not be less than 8 characters',16,1)
				rollback tran
			end

		--	select 
		--		@Count = count(1)
		--	from inserted
		--	where Payment_Mode_ID = 2
		--	and len(Card_No) > 9
			
		--	if (@Count > 0)
		--	begin
		--		raiserror('NHIS Card# Should not be greater than 9 characters',16,1)
		--		rollback tran
		--	end
		
		--	select 
		--		@Count = count(1)
		--	from inserted c, Patients p
		--	where c.Patient_ID = p.Patient_ID
		--	and c.Payment_Mode_ID = 2
		--	and len(Card_No) = 9
		--	and datediff(day,p.birth_dt,getdate()) > 90
			
		--	if (@Count > 0)
		--	begin
		--		raiserror('AGE of NHIS Card Holder Should between 0-90 days to Qualify for 9 Characters',16,1)
		--		rollback tran
		--	end


		--	select 
		--		@Count = count(1)
		--	from inserted c, Patients p
		--	where c.Patient_ID = p.Patient_ID
		--	and c.Payment_Mode_ID = 2
		--	and len(Card_No) = 8
		--	and datediff(day,p.birth_dt,getdate()) <= 90
			
		--	if (@Count > 0)
		--	begin
		--		raiserror('AGE of NHIS Card Holder Should be above 90 days to Qualify for 8 Characters',16,1)
		--		rollback tran
		--	end
		--end

		--select 
		--	@flag = count(1)
		--from deleted
		--where Payment_Mode_ID = 1

		--if (@flag > 0)
		--begin
		--	raiserror('Cash&Carry Card Cannot Be Modified',16,1)
		--	rollback tran
		end
end

GO

-- ===== SQL_TRIGGER: dbo.trg_patients_insert ON Patients =====
CREATE trigger  [dbo].[trg_patients_insert]
on [dbo].[Patients]
for insert
as
begin
	
	declare 
		 @error_number	int = 0
		,@error_message sysname = ''
		,@folder_no		varchar(15)
		,@ifolder_no	varchar(15)

	select @ifolder_no = folder_no from inserted
	
	set @folder_no = dbo.get_folder_no(@ifolder_no)
	
	update Patients set Folder_No = @folder_no
	where Patient_ID in (select Patient_ID from inserted)
	
	update Patients set
		Mobile_No = '0240000000'
	where Patient_ID in (select patient_id from inserted)
	and len(mobile_no) != 10

	/* create other info */
	insert patient_other_info(patient_id)
	select patient_id from inserted
	
	/*Balance Table */
	insert PatientAccountTable(PatientID)
	select Patient_ID from inserted
	
	/* create card */
	insert Patient_Cards
	(Patient_ID,Payment_Mode_ID, Card_No, card_serial_no, Start_Dt,End_Dt)
	select 
		patient_id = i.Patient_ID
		,payment_mode_id =  1
	    ,card_no = @folder_no + 'CASH' + convert(char(3), dbo.FnGetRandomNo())
		,card_serial_no = 'CSN' + folder_no + convert(char(3), dbo.FnGetRandomNo())
	    ,start_dt = GETDATE()
	    ,end_dt = DATEADD(year,300,getdate())
	from inserted i
	
	update Patients set
		Enroll_Dt =  CONVERT(date, getdate())
	where Patient_ID in (select Patient_ID from inserted)
	
	if (@folder_no != @ifolder_no)
	begin
		begin try
			update last_folder_no set folder_no = CONVERT(numeric(20),@folder_no)
		end try
		begin catch
			return
		end catch
	end
	
	begin try
		insert locations(description)
		select distinct dbo.ProperCase(location) from inserted
		where location not in (select description from locations)
	end try
	begin catch
		select @error_number = ERROR_NUMBER(), @error_message = ERROR_MESSAGE()
	end catch
	
end

GO

-- ===== SQL_TRIGGER: dbo.trg_patients_update ON Patients =====

CREATE trigger [dbo].[trg_patients_update]
on [dbo].[Patients]
for update
as
begin
	declare 
		 @error_number int = 0
		,@error_message sysname = ''
		,@Count int

	
	select 
		@Count = count(1)
	from inserted
	where len(Mobile_no) != 10

	if(@Count > 0)
	begin
		update Patients set
			Mobile_No = '0240000000'
		where Patient_ID in (select patient_id from inserted)
		and len(mobile_no) != 10		
	end
	
	--if(@Count > 0)
	--begin
	--	raiserror('Mobile Number Should be 10 Characters !!!', 16,1)
	--	rollback tran
	--	return 
	--end

	begin try
		insert into locations(description)
		select distinct 
			location
		from inserted
		where location not in (select description from locations)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_PRODUCT_INSERT ON Products =====

CREATE TRIGGER TRG_PRODUCT_INSERT
ON PRODUCTS
FOR INSERT
AS
BEGIN
DECLARE @ERROR_ID INT, @ERROR_MSG VARCHAR(100)

	INSERT INTO Product_Types(Product_ID,Code,Name,Brand_ID,Manufacturer_ID)
						SELECT Product_ID,Code,Name,1,1 FROM inserted
						
	SELECT @ERROR_ID = @@ERROR, @ERROR_MSG = ERROR_MESSAGE()
	
	IF (@ERROR_ID != 0)
	BEGIN
		RAISERROR(@ERROR_MSG, 16,1)
		ROLLBACK TRAN 
		RETURN
	END
END

GO

-- ===== SQL_TRIGGER: dbo.TRG_PRODUCT_TYPES_INSERT ON Product_Types =====

CREATE TRIGGER [dbo].[TRG_PRODUCT_TYPES_INSERT]
ON [dbo].[Product_Types]
FOR INSERT
AS
BEGIN
DECLARE @ERROR_ID INT, @ERROR_MSG VARCHAR(100)
BEGIN TRAN 
	INSERT INTO Product_Packages(Product_Type_ID,Package_ID)
							SELECT Product_Type_ID, 1 FROM inserted
							
	SELECT @ERROR_ID = @@ERROR, @ERROR_MSG = ERROR_MESSAGE()
	
	IF (@ERROR_ID != 0)
	BEGIN
		RAISERROR(@ERROR_MSG, 16,1)
		ROLLBACK TRAN 
		RETURN
	END

COMMIT TRAN 

END
GO

-- ===== SQL_TRIGGER: dbo.trg_productCategoryInsertUpdateDelete ON Product_Category =====
create trigger trg_productCategoryInsertUpdateDelete
on product_category for insert,update,delete
as
begin
	raiserror('Cannot Add/Update/Delete Product Category',13,10)
	rollback
end

GO

-- ===== SQL_TRIGGER: dbo.trg_queue_patients_add ON queue_patients =====
create trigger trg_queue_patients_add
on queue_patients for insert as
begin
	insert into queue_patient_history
	(queue_id,priority_id,dept_id,action,status_id,u_priority_id,u_dept_id,u_action, act)
		select
			 queue_id
			,priority_id
			,dept_id
			,action
			,status_id
			,u_priority_id	= 1
			,u_dept_id		= 1
			,u_action		= 1
			,act			='I'
		from inserted

	update queue_patients set 
	    history_id = (select max(history_id) from queue_patient_history where queue_id = i.queue_id)
	from queue_patients p, inserted i
	where p.queue_id = i.queue_id

end

GO

-- ===== SQL_TRIGGER: dbo.trg_queue_patients_update ON queue_patients =====

create trigger trg_queue_patients_update
on queue_patients for update as
begin
	insert into queue_patient_history
	(queue_id,priority_id,dept_id,action,status_id,u_priority_id,u_dept_id,u_action, act)
		select
			 queue_id		= i.queue_id
			,priority_id	= i.priority_id
			,dept_id		= i.dept_id
			,action			= i.action
			,status_id		= i.status_id
			,u_priority_id	= (case when i.priority_id = d.priority_id then 0 else 1 end)
			,u_dept_id		= (case when i.dept_id = d.dept_id then 0 else 1 end)
			,u_action		= (case when i.action = d.action then 0 else 1 end)
			,act			='U'
		from inserted i, deleted d
		where i.queue_id = d.queue_id

	update queue_patients set 
		action_by = system_user
	   ,action_dt = getdate()
	where queue_id in (select queue_id from inserted)

	update queue_patients set 
	   history_id = (select max(history_id) from queue_patient_history where queue_id = i.queue_id)
	from queue_patients p, inserted i, deleted d
	where p.queue_id = i.queue_id
	and p.queue_id = d.queue_id
	and d.dept_id != i.dept_id

end

GO

-- ===== SQL_TRIGGER: dbo.trg_queues_add ON queues =====

create trigger trg_queues_add 
on queues for insert as
begin
	insert into queue_log(queue_id
	,priority_id,flow_id,step_id,dept_id,remarks,status_id, operator, patient_id, attendance_id
	,u_priority_id,u_flow_id,u_step_id,u_dept_id,u_remarks,u_status_id, u_operator, u_patient_id, u_attendance_id
	,log_action)
	select queue_id
	,priority_id,flow_id,step_id,dept_id,remarks,status_id, operator, patient_id, attendance_id
	,u_priority_id = 1,u_flow_id = 1,u_step_id = 1,u_dept_id = 1,u_remarks = 1,u_status_id = 1
	, u_operator = 1, u_patient_id = 1, u_attendance_id = 1
	,log_action = 'I'
	from inserted
end

GO

-- ===== SQL_TRIGGER: dbo.trg_queues_update ON queues =====

create trigger trg_queues_update
on queues for update as
begin
	
	if(update(qdate))
	begin
		raiserror('Update Of Queue Date is not Permitted', 16,1)
		rollback tran
		return
	end

	if(update(name))
	begin
		raiserror('Customer Name Update is not Permitted', 16,1)
		rollback tran
		return
	end

	if(update(branch_id))
	begin
		raiserror('Facility Branch Update is not Permitted', 16,1)
		rollback tran
		return
	end


	if(update(created_by) or update(created_on)  or update(session_id))
	begin
		raiserror('Metadata Update is not Permitted', 16,1)
		rollback tran
		return
	end

	--insert into queue_log(queue_id,priority_id,flow_id,step_id,dept_id,remarks,status_id, operator, patient_id, attendance_id,log_action)
	--select queue_id,priority_id,flow_id,step_id,dept_id,remarks,status_id, operator, patient_id, attendance_id,log_action = 'U'
	--from inserted

	insert into queue_log(queue_id
	,priority_id,flow_id,step_id,dept_id,remarks,status_id, operator, patient_id, attendance_id
	,u_priority_id,u_flow_id,u_step_id,u_dept_id,u_remarks,u_status_id, u_operator, u_patient_id, u_attendance_id
	,log_action)
	select 
	 i.queue_id,i.priority_id,i.flow_id,i.step_id,i.dept_id,i.remarks,i.status_id,i.operator,i.patient_id,i.attendance_id
	,u_priority_id = (case when i.priority_id = d.priority_id then 0 else 1 end)
	,u_flow_id = (case when i.flow_id = d.flow_id then 0 else 1 end)
	,u_step_id = (case when i.step_id = d.step_id then 0 else 1 end)
	,u_dept_id = (case when i.dept_id = d.dept_id then 0 else 1 end)
	,u_remarks = (case when isnull(i.remarks,'') = isnull(d.remarks,'') then 0 else 1 end)
	,u_status_id = (case when i.status_id = d.status_id then 0 else 1 end)
	,u_operator = (case when isnull(i.operator,'') = isnull(d.operator,'') then 0 else 1 end)
	,u_patient_id = (case when isnull(i.patient_id,0) = isnull(d.patient_id,0) then 0 else 1 end)
	,u_attendance_id = (case when isnull(i.attendance_id,0) = isnull(d.attendance_id,0) then 0 else 1 end)
	,log_action = 'U'
	from inserted i, deleted d
	where i.queue_id = d.queue_id

	update queues set 
		modified_by = system_user
	   ,modified_on = getdate()
	where queue_id in (select queue_id from inserted)
end

GO

-- ===== SQL_TRIGGER: dbo.trg_request_details_add ON request_details =====

create trigger trg_request_details_add
on request_details for insert
as
begin
	declare @flag int = 0, @count int = 0
	
	select 
		@count =  count(1)
	from inserted

	select
		@flag =  count(1)
	from inserted i, requests r
	where i.request_id = r.request_id
	and i.created_user = r.request_user
	and i.created_warehouse_id = r.request_warehouse_id

	if(@flag != @count)
	begin
		raiserror('Only Request User in Origin Warehouse is granted this Permission',13,10)
		rollback tran
		return
	end

	select 
		@flag =  count(1)
	from inserted d
	where dbo.fn_inventory_request_permit(d.request_id,'update_request') = 1


	if(@flag != @count)
	begin
		raiserror('Status Does Not Permit Insert/Update',13,10)
		rollback tran
		return
	end
end

GO

-- ===== SQL_TRIGGER: dbo.trg_request_details_delete ON request_details =====

create trigger [dbo].[trg_request_details_delete]
on [dbo].[request_details] for delete
as
begin
	declare @flag int = 0, @count int = 0
	
	select 
		@count =  count(1)
	from deleted

	select
		@flag =  count(1)
	from deleted i, requests r
	where i.request_id = r.request_id
	and i.created_user = r.request_user
	and i.created_warehouse_id = r.request_warehouse_id

	if(@flag != @count)
	begin
		raiserror('Only Request User in Origin Warehouse is granted Delete Permission',13,10)
		rollback tran
		return
	end

	select 
		@flag =  count(1)
	from deleted d
	where dbo.fn_inventory_request_permit(d.request_id,'update_request') = 1


	if(@flag != @count)
	begin
		raiserror('Status Does Not Permit Delete',13,10)
		rollback tran
		return
	end
end


GO

-- ===== SQL_TRIGGER: dbo.trg_request_details_update ON request_details =====

create trigger trg_request_details_update
on request_details for update
as
begin
	declare @flag int = 0, @count int = 0
	
	select 
		@count =  count(1)
	from inserted

	select
		@flag =  count(1)
	from inserted i, requests r
	where i.request_id = r.request_id
	and i.created_user = r.request_user
	and i.created_warehouse_id = r.request_warehouse_id

	if(@flag != @count)
	begin
		raiserror('Only Request User in Origin Warehouse is granted this Permission',13,10)
		rollback tran
		return
	end

	select 
		@flag =  count(1)
	from deleted d
	where dbo.fn_inventory_request_permit(d.request_id,'update_request') = 1


	if(@flag != @count)
	begin
		raiserror('Status Does Not Permit Insert/Update',13,10)
		rollback tran
		return
	end
end

GO

-- ===== SQL_TRIGGER: dbo.trg_request_insert ON requests =====

create trigger trg_request_insert
on requests for insert
as begin
	declare 
		 @request_tran_log_id bigint
		,@supply_tran_log_id bigint

		insert into item_tran_log(tran_type_id, origin_id, tax, remarks)
					select 3, request_id, 0, convert(varchar(100),'Requisition Supply To ' + w.Name)
					from inserted i, WareHouses w
					where i.request_warehouse_id =  w.WareHouse_ID

		select @supply_tran_log_id = scope_identity()


		insert into item_tran_log(tran_type_id, origin_id, tax, remarks)
					select 4, request_id, 0, convert(varchar(100),'Requisition Supply Received From ' + w.Name)
					from inserted i, WareHouses w
					where i.supply_warehouse_id =  w.WareHouse_ID

		select @request_tran_log_id = scope_identity()
			
	update requests set 
		request_tran_log_id = @request_tran_log_id
		,supply_tran_log_id = @supply_tran_log_id
	where request_id in (select request_id from inserted)

	insert into request_status_log(request_id,status_id,utype_id)
	select request_id,status_id,1 from inserted

end

GO

-- ===== SQL_TRIGGER: dbo.trg_request_update ON requests =====

CREATE trigger trg_request_update
on [dbo].[requests] instead of update
as
begin
	declare 
		 @flag int
		,@warehouse_id int = dbo.My_WareHouse_ID()
	
	if not exists(select 1 from request_status_log where request_id in (select request_id from inserted))
	begin
		return
	end

	if not ((update(status_id)) or (update(archived)))
	begin
		raiserror('Invalid Column Update !!',16,1)
		rollback tran
		return
	end

	if(update(archived))
	begin
		select 
			@flag = count(1)
		from deleted d
		where dbo.fn_inventory_request_permit(d.request_id,'archive') = 0

		if(@flag > 0)
		begin
			raiserror('Archive Modification not permitted for Request !!',16,1)
			rollback tran
			return
		end
		
	end

	if(update(status_id))
	begin
		
		--select 
		--	@flag = count(1)
		--from deleted d
		--where dbo.fn_inventory_request_permit(d.request_id,'update_status') = 0 

		--if(@flag > 0)
		--begin
		--	raiserror('Use Status Update Not Permit on this Request !!',16,1)
		--	rollback tran
		--	return
		--end	

		select 
			@flag = count(1)
		from deleted d, request_status drs, inserted i
		where d.request_id = i.request_id
		and d.status_id = drs.status_id
		and i.status_id  not in (drs.nxt_status_id, drs.rej_status_id)

		if(@flag > 0)
		begin
			raiserror('Updated Status is not within allowable range !!',16,1)
			rollback tran
			return
		end
	
		select 
			@flag = count(1)
		from deleted d, request_status rs, request_rules rr
		where d.status_id = rs.status_id
		and rs.required_utype_id = rr.utype_id
		and rs.status_id = rr.status_id
		and rr.allow_update_status != 1

		if(@flag > 0)
		begin
			raiserror('Current Status Doesnt Permit Change !!',16,1)
			rollback tran
			return
		end


		select 
			@flag = count(1)
		from deleted d, inserted i, request_status rs, request_rules rr
		where d.request_id = i.request_id
		and d.status_id = rs.status_id
		and rs.required_utype_id = rr.utype_id
		and rs.status_id = rr.status_id
		and rr.allow_update_request = 1
		and i.status_id =  rs.nxt_status_id
		and dbo.fn_inventory_request_detail_count(d.request_id) = 0

		if(@flag > 0)
		begin
			raiserror('Current Status Require Items to Be Added before Proceeding !!',16,1)
			rollback tran
			return
		end



		select 
			@flag = count(1)
		from deleted d, inserted i, request_status rs, request_rules rr
		where d.request_id = i.request_id
		and d.status_id = rs.status_id
		and rs.required_utype_id = rr.utype_id
		and rs.status_id = rr.status_id
		and rr.allow_update_supply = 1
		and i.status_id =  rs.nxt_status_id
		and dbo.fn_inventory_request_supply_count(d.request_id) = 0

		if(@flag > 0)
		begin
			raiserror('Current Status Require Items to Be Supplied before Proceeding !!',16,1)
			rollback tran
			return
		end

	end

	update requests set
		 archived = i.archived
		,status_id = i.status_id
	from requests r, inserted i
	where r.request_id = i.request_id

	insert into request_status_log(request_id, status_id, utype_id)
	select r.request_id, r.status_id, ds.required_utype_id
	from inserted r , request_status s, deleted d, request_status ds
	where r.request_id = d.request_id
	and d.status_id = ds.status_id
	and r.status_id = s.status_id
	and r.request_id in
	(select i.request_id 
		from inserted i, deleted d
	  where i.request_id = d.request_id 
	  and i.status_id != d.status_id)

	update requests set 
	 modified_by = system_user
	,modified_on = getdate()
	,modified_warehouse_id = @warehouse_id
	where request_id in (select request_id from inserted )
end

GO

-- ===== SQL_TRIGGER: dbo.trg_service_list_insert ON Service_List =====
CREATE trigger trg_service_list_insert
on service_list for insert as
begin
	insert into service_result_templates(service_id,description,normal, units)
	select 
		 service_id
		,description
		,normal = ''
		,units = ''
	from inserted
end

GO

-- ===== SQL_TRIGGER: dbo.TRG_USER_DEFAULT_INSERT_UPDATE ON User_Defaults =====
CREATE TRIGGER TRG_USER_DEFAULT_INSERT_UPDATE
ON USER_DEFAULTS
FOR INSERT, UPDATE
AS
BEGIN
	DECLARE @BRANCH_ID INT, @WAREHOUSE_ID INT, @DEFAULT_ID INT, @USER_NAME SYSNAME

	SELECT 
		 @DEFAULT_ID = DEFAULT_ID
		,@USER_NAME = SysUser_Name
		,@BRANCH_ID = BRANCH_ID 
		,@WAREHOUSE_ID = WAREHOUSE_ID 
	FROM INSERTED
	
	IF NOT EXISTS(SELECT NAME FROM VW_Users WHERE name = @USER_NAME)
	BEGIN
		IF NOT(@USER_NAME IN('SA'))
		BEGIN
			RAISERROR('User name does not exist', 16,1)
			ROLLBACK TRAN
			RETURN
		END
	END

	IF(DBO.WareHouse_Branch_ID(@WAREHOUSE_ID) != @BRANCH_ID)
	BEGIN
			RAISERROR('Warehouse does not Exist in Branch', 16,1)
			ROLLBACK TRAN
			RETURN
	END

END




GO

-- ===== SQL_TRIGGER: dbo.trg_User_defaults_log_insert ON User_defaults_log =====
create trigger trg_User_defaults_log_insert
on User_defaults_log for insert
as
begin
	insert into User_defaults_log
		(Default_ID,SysUser_Name,Branch_ID,WareHouse_ID,dept_id, log_action)
	select
	Default_ID,SysUser_Name,Branch_ID,WareHouse_ID,dept_id, 'I'
	from inserted

end

GO

-- ===== SQL_TRIGGER: dbo.trg_User_defaults_log_update ON User_defaults_log =====
create trigger trg_User_defaults_log_update
on User_defaults_log for update
as
begin
	insert into User_defaults_log
		(Default_ID,SysUser_Name,Branch_ID,WareHouse_ID,dept_id, log_action)
	select
	Default_ID,SysUser_Name,Branch_ID,WareHouse_ID,dept_id, 'U'
	from inserted
	
	update User_defaults set modify_by = system_user, modify_dt = getdate()
	where Default_ID in (select default_id from inserted)

end

GO

-- ===== SQL_TRIGGER: dbo.TrgAttendanceServiceResultAddEdit ON attendance_service_results =====
create trigger TrgAttendanceServiceResultAddEdit
on attendance_service_results
for insert, update
as
begin
	if exists(select * 
				from inserted i, Attendance_Service s
				where i.Attendance_Service_ID = s.Attendance_Service_ID
				and s.Accepted = 0 )
	begin
		raiserror('Service Is not Accepted, Action Failed !!',16,10)
		rollback transaction
		return
	end
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerAttendanceODQInsert ON AttendanceODQTable =====

create trigger TriggerAttendanceODQInsert
on AttendanceODQTable
for insert
as
begin
	declare @ErrorNumber int
	begin try
		insert OdqquestionsTable(Question)
		select distinct
			dbo.ProperCase(rtrim(ltrim(Question)))
		from inserted
		where rtrim(ltrim(Question)) not in (select rtrim(ltrim(Question)) from OdqQuestionsTable)
		
		insert OdqAnswersTable(Answer)
		select distinct
			dbo.ProperCase(rtrim(ltrim(Answer)))
		from inserted
		where rtrim(ltrim(Answer)) not in (select rtrim(ltrim(Answer)) from OdqAnswersTable)
	end try
	begin catch
		set @ErrorNumber = 1
	end catch
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerAttendanceODQUpdate ON AttendanceODQTable =====

create trigger TriggerAttendanceODQUpdate
on AttendanceODQTable
for update
as
begin
	declare @ErrorNumber int

	update AttendanceODQTable set
		 UpdatedBy = system_user
		,UpdatedOn = getdate()
	where EnumValue in (select EnumValue from inserted)
	
	begin try
		insert OdqquestionsTable(Question)
		select distinct
			dbo.ProperCase(rtrim(ltrim(Question)))
		from inserted
		where rtrim(ltrim(Question)) not in (select rtrim(ltrim(Question)) from OdqQuestionsTable)
		
		insert OdqAnswersTable(Answer)
		select distinct
			dbo.ProperCase(rtrim(ltrim(Answer)))
		from inserted
		where rtrim(ltrim(Answer)) not in (select rtrim(ltrim(Answer)) from OdqAnswersTable)
	end try
	begin catch
		set @ErrorNumber = 1
	end catch
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerAttendancePhysicalExamInsert ON AttendancePhysicalExamTable =====

create trigger TriggerAttendancePhysicalExamInsert
on AttendancePhysicalExamTable
for insert
as
begin
	declare @ErrorNumber int
	begin try
		insert PhysicalExamTestTable(Test)
		select distinct
			dbo.ProperCase(rtrim(ltrim(Test)))
		from inserted
		where rtrim(ltrim(Test)) not in (select rtrim(ltrim(Test)) from PhysicalExamTestTable)
		
		insert PhysicalExamResultTable(Result)
		select distinct
			dbo.ProperCase(rtrim(ltrim(Result)))
		from inserted
		where rtrim(ltrim(Result)) not in (select rtrim(ltrim(Result)) from PhysicalExamResultTable)
	end try
	begin catch
		set @ErrorNumber = 1
	end catch
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerAttendancePhysicalExamUpdate ON AttendancePhysicalExamTable =====

create trigger TriggerAttendancePhysicalExamUpdate
on AttendancePhysicalExamTable
for update
as
begin
	declare @ErrorNumber int

	update AttendancePhysicalExamTable set
		 UpdatedBy = system_user
		,UpdatedOn = getdate()
	where EnumValue in (select EnumValue from inserted)
	
	begin try
		insert PhysicalExamTestTable(Test)
		select distinct
			dbo.ProperCase(rtrim(ltrim(Test)))
		from inserted
		where rtrim(ltrim(Test)) not in (select rtrim(ltrim(Test)) from PhysicalExamTestTable)
		
		insert PhysicalExamResultTable(Result)
		select distinct
			dbo.ProperCase(rtrim(ltrim(Result)))
		from inserted
		where rtrim(ltrim(Result)) not in (select rtrim(ltrim(Result)) from PhysicalExamResultTable)
	end try
	begin catch
		set @ErrorNumber = 1
	end catch
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerattendanceSymptomsAdd ON attendance_symptoms =====

create trigger TriggerattendanceSymptomsAdd
on attendance_symptoms
for insert
as
begin
	insert MedicalNotesLogTable(LogDate,LogTime,LogUser,AttendanceID,CategoryID,Notes,Guid)
		select
		 LogDate		= i.created_on
		,LogTime		= i.created_on
		,LogUser		= i.created_by
		,AttendanceID	= i.attendance_id
		,CategoryID		= 6
		,Notes			= convert(varchar(8000), s.description)
		,Guid			= i.Guid
	from inserted i, symptoms s
	where i.symptom_id = s.symptom_id
	and i.Guid not in (select Guid from MedicalNotesLogTable)
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerattendanceSymptomsDelete ON attendance_symptoms =====

create trigger TriggerattendanceSymptomsDelete
on attendance_symptoms
for delete
as
begin
	delete from MedicalNotesLogTable where Guid in (select Guid from deleted)
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerattendanceSymptomsUpdate ON attendance_symptoms =====
create trigger TriggerattendanceSymptomsUpdate
on attendance_symptoms
for update
as
begin
	update m set
		 m.LogDate		= i.created_on
		,m.LogTime		= i.created_on
		,m.LogUser		= i.created_by
		,m.Notes		= convert(varchar(8000), s.description)
	from MedicalNotesLogTable m, inserted i, symptoms s
	where m.Guid = i.Guid
	and i.symptom_id = s.symptom_id
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerCashPostingDelete ON CashPostingTable =====
create trigger [dbo].[TriggerCashPostingDelete]
 on [dbo].[CashPostingTable]
for delete
as
begin
	declare @PatientBalances table
		(PatientID	int				not null primary key
		,Balance	decimal(20,6)	not null default(0))

	declare @Postings table
		(CashPostingID numeric(38) not null primary key
		,Debit decimal(20,6)
		,Credit decimal(20,6)
		,Balance decimal(20,6)
		,Allow char(1) not null default('N')
		,ParentID numeric(38) null 
		,IsWriteOff bit not null default(0))

	declare @PostingGroup table
		(ID				numeric(38) identity primary key
		,CashPostingID	numeric(38)
		,Debit			decimal(20,6)
		,Credit			decimal(20,6)
		,Balance		decimal(20,6))		
		
	declare @Summation table
		(CashPostingID numeric(38) not null primary key
		,Debit decimal(20,6) not null default(0)
		,Credit decimal(20,6) not null default(0)
		,Balance decimal(20,6)not null default(0))

	declare @WriteOff table
		(ID				numeric(38) identity primary key
		,CashPostingID	numeric(38)
		,Debit			decimal(20,6)
		,Credit			decimal(20,6))

	insert @Postings(CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where CashPostingID in(select CashPostingID from deleted)

	insert @Postings(CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where CashPostingID in(select ParentID from deleted)
	and CashPostingID not in (select CashPostingID from @Postings)
	
	insert @Postings(CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where ParentID in (select ParentID from deleted)
	and CashPostingID not in (select CashPostingID from @Postings)
	
	insert @Postings(CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where ParentID in (select CashPostingID from deleted)
	and CashPostingID not in (select CashPostingID from @Postings)
		
	insert @WriteOff(CashPostingID,Debit,Credit)
	select
		 CashPostingID = ParentID
		,Debit = sum(Debit)
		,Credit = sum(Credit)
	from @Postings
	where IsWriteOff = 1
	group by ParentID
	 
	 delete from @Postings where ParentID is not null
	 
	insert @Postings(CashPostingID,Debit,Credit,Balance,ParentID)
	select
		 PostingID	= c.CashPostingID
		,Debit		= c.Debit
		,Credit		= c.Credit
		,Balance	= c.Balance
		,ParentID	= c.ParentID
	from @Postings p,CashPostingTable c
	where p.CashPostingID = c.ParentID
	and c.IsWriteOff = 0
	
	insert @PostingGroup(CashPostingID,Debit,Credit,Balance)
	select
		 CashPostingID = isnull(p.ParentID,p.CashPostingID)
		,Debit
		,Credit
		,Balance
	from @Postings p 
	
	insert @Summation(CashPostingID,Debit,Credit)
	select 
		 CashPostingID
		,Debit = sum(Debit)
		,Credit = sum(Credit)
	from @PostingGroup
	group by CashPostingID

	 update s set
		s.Debit = s.Debit - w.Credit + w.Debit
	from @Summation s, @WriteOff w
	where s.CashPostingID = w.CashPostingID	

	update s set
		s.Balance = s.Debit - s.Credit
	from @Summation s

	update c set
		 c.AmountCharged = s.Debit
		,c.AmountPaid = s.Credit
		,c.AmountDue =  case when s.Balance > 0 then s.Balance else 0 end
		,c.RefundDue =  case when  s.Balance < 0 then abs(s.Balance) else 0 end
		,c.AllowUpdate = case when s.Balance = 0 then 'N' else 'Y' end
	from CashPostingTable c, @Summation s
	where c.CashPostingID = s.CashPostingID
	
	
	insert @PatientBalances(PatientID,Balance)
	select
		 PatientID
		,Balance = sum(Credit) - sum(Debit)
		from CashPostingTable c
		where c.PatientID in 
	 (select distinct PatientID from deleted)
	 group by c.PatientID
	 
	update P set
		 p.Balance = d.Balance
		,p.LastUpdated = getdate()
	from PatientAccountTable p, @PatientBalances d
	where p.PatientID = d.PatientID
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerCashPostingInsert ON CashPostingTable =====

CREATE trigger TriggerCashPostingInsert
 on  CashPostingTable
for insert
as
begin

	declare @TransID uniqueIdentifier = newid()

	insert TransTable(TransID,Description) values (@TransID,'Insert Into CashPostingTable')

	insert TransPostingsTable(TransID, CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 TransID	= @TransID
		,PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where CashPostingID in(select CashPostingID from inserted)

	insert TransPostingsTable(TransID,CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 TransID	= @TransID
		,PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where CashPostingID in(select ParentID from inserted)
	and CashPostingID not in (select CashPostingID from TransPostingsTable where TransID = @TransID)
	
	insert TransPostingsTable(TransID,CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 TransID	= @TransID
		,PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where ParentID in (select ParentID from inserted)
	and CashPostingID not in (select CashPostingID from TransPostingsTable where TransID = @TransID)
	
	insert TransPostingsTable(TransID,CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 TransID	= @TransID
		,PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where ParentID in (select CashPostingID from inserted)
	and CashPostingID not in (select CashPostingID from TransPostingsTable where TransID = @TransID)
		
	insert TransWriteOffTable(TransID,CashPostingID,Debit,Credit)
	select
		 TransID	= @TransID
		,CashPostingID = ParentID
		,Debit = sum(Debit)
		,Credit = sum(Credit)
	from TransPostingsTable 
	where TransID = @TransID
	and IsWriteOff = 1
	group by ParentID
	 
	delete from TransPostingsTable where TransID = @TransID and ParentID is not null
	 
	insert TransPostingsTable(TransID,CashPostingID,Debit,Credit,Balance,ParentID)
	select
		 TransID	= @TransID
		,PostingID	= c.CashPostingID
		,Debit		= c.Debit
		,Credit		= c.Credit
		,Balance	= c.Balance
		,ParentID	= c.ParentID
	from TransPostingsTable p,CashPostingTable c
	where TransID = @TransID
	and p.CashPostingID = c.ParentID
	and c.IsWriteOff = 0
	
	insert TransPostingGroupTable(TransID,CashPostingID,Debit,Credit,Balance)
	select
		 TransID = @TransID
		,CashPostingID = isnull(p.ParentID,p.CashPostingID)
		,Debit
		,Credit
		,Balance
	from TransPostingsTable p 
	where p.TransID = @TransID
	
	insert TransSummationTable(TransID,CashPostingID,Debit,Credit)
	select
		 TransID = @TransID
		,CashPostingID
		,Debit = sum(Debit)
		,Credit = sum(Credit)
	from TransPostingGroupTable
	where TransID = @TransID
	group by CashPostingID

	update s set
		s.Debit = s.Debit - w.Credit + w.Debit
	from TransSummationTable s, TransWriteOffTable w
	where s.CashPostingID = w.CashPostingID
	and s.TransID = @TransID
	and w.TransID = @TransID

	update s set
		s.Balance = s.Debit - s.Credit
	from TransSummationTable s
	where s.TransID = @TransID
	
	update c set
		 c.AmountCharged = s.Debit
		,c.AmountPaid = s.Credit
		,c.AmountDue =  case when s.Balance > 0 then s.Balance else 0 end
		,c.RefundDue =  case when  s.Balance < 0 then abs(s.Balance) else 0 end
		,c.AllowUpdate = case when s.Balance = 0 then 'N' else 'Y' end
		,c.flag		 = 'I'
	from CashPostingTable c, TransSummationTable s
	where c.CashPostingID = s.CashPostingID
	and s.TransID = @TransID
	
	insert TransPatientBalancesTable(TransID,PatientID,Balance)
	select
		 TransID	= @TransID
		,PatientID
		,Balance = sum(Credit) - sum(Debit)
		from CashPostingTable c
		where c.PatientID in 
	 (select distinct PatientID from inserted)
	 group by c.PatientID
	 
	update P set
		 p.Balance = d.Balance
		,p.LastUpdated = getdate()
	from PatientAccountTable p, TransPatientBalancesTable d
	where p.PatientID = d.PatientID
	and d.TransID = @TransID

	delete from TransTable where TransID = @TransID
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerCashPostingSessionItemAdd ON CashPostingSessionItemTable =====
CREATE trigger TriggerCashPostingSessionItemAdd
on CashPostingSessionItemTable for insert
as
begin
	update p set
		p.Balance = i.AmountPaid - p.AmountDue + i.RefundDue - i.RefundPaid
	from CashPostingSessionItemTable p, inserted i
	where p.EnumValue = i.EnumValue
	
	update s set
		 s.TotalAmountDue = i.TotalAmountDue
		,s.TotalRefundDue = i.TotalRefundDue
		,s.TotalAmountPaid = i.TotalAmountPaid
		,s.TotalRefundPaid = i.TotalRefundPaid
		,s.TotalBalance = i.TotalBalance
		,s.CashChanged	= case when s.CashReceived - i.TotalAmountDue < 0 then 0 else s.CashReceived - i.TotalAmountDue  end
	from CashPostingSessionTable s,
	(select 
		 SessionID
		,TotalAmountDue = sum(AmountDue)
		,TotalRefundDue	= sum(RefundDue)
		,TotalAmountPaid = sum(AmountPaid)
		,TotalRefundPaid = sum(RefundPaid)
		,TotalBalance	= sum(Balance)
	 from CashPostingSessionItemTable
	 where SessionID in (select distinct SessionID from inserted)
	 group by SessionID
	 ) i
	 where s.SessionID =  i.SessionID
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerCashPostingSessionItemDelete ON CashPostingSessionItemTable =====

create trigger TriggerCashPostingSessionItemDelete
on CashPostingSessionItemTable for delete
as
begin

	update s set
		 s.TotalAmountDue = i.TotalAmountDue
		,s.TotalRefundDue = i.TotalRefundDue
		,s.TotalAmountPaid = i.TotalAmountPaid
		,s.TotalRefundPaid = i.TotalRefundPaid
		,s.TotalBalance = i.TotalBalance
	from CashPostingSessionTable s,
	(select 
		 SessionID
		,TotalAmountDue = sum(AmountDue)
		,TotalRefundDue	= sum(RefundDue)
		,TotalAmountPaid = sum(AmountPaid)
		,TotalRefundPaid = sum(RefundPaid)
		,TotalBalance	= sum(Balance)
	 from CashPostingSessionItemTable
	 where SessionID in (select distinct SessionID from deleted)
	 group by SessionID
	 ) i
	 where s.SessionID =  i.SessionID
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerCashPostingSessionItemUpdate ON CashPostingSessionItemTable =====
CREATE trigger TriggerCashPostingSessionItemUpdate
on CashPostingSessionItemTable for update
as
begin
	update p set
		p.Balance = i.AmountPaid - p.AmountDue + i.RefundDue - i.RefundPaid
	from CashPostingSessionItemTable p, inserted i
	where p.EnumValue = i.EnumValue
	
	update s set
		 s.TotalAmountDue = i.TotalAmountDue
		,s.TotalRefundDue = i.TotalRefundDue
		,s.TotalAmountPaid = i.TotalAmountPaid
		,s.TotalRefundPaid = i.TotalRefundPaid
		,s.TotalBalance = i.TotalBalance
		,s.CashChanged	= case when s.CashReceived - i.TotalAmountDue < 0 then 0 else s.CashReceived - i.TotalAmountDue  end
	from CashPostingSessionTable s,
	(select 
		 SessionID
		,TotalAmountDue = sum(AmountDue)
		,TotalRefundDue	= sum(RefundDue)
		,TotalAmountPaid = sum(AmountPaid)
		,TotalRefundPaid = sum(RefundPaid)
		,TotalBalance	= sum(Balance)
	 from CashPostingSessionItemTable
	 where SessionID in (select distinct SessionID from inserted)
	 group by SessionID
	 ) i
	 where s.SessionID =  i.SessionID
	 
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerCashPostingSessionUpdate ON CashPostingSessionTable =====
create trigger TriggerCashPostingSessionUpdate
on CashPostingSessionTable
for update
as
begin
	if(update(CashReceived))
	begin
		update s set
			s.CashChanged	= case when s.CashReceived - s.TotalAmountDue < 0 then 0 else s.CashReceived - s.TotalAmountDue  end
		from CashPostingSessionTable s, inserted i
		where s.SessionID = i.SessionID 
	end
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerCashPostingUpdate ON CashPostingTable =====

CREATE trigger TriggerCashPostingUpdate
 on CashPostingTable
for update
as
begin
	
	if((update(Pick)) or (update(Flag)))
	begin
		return
	end

	declare @TransID uniqueIdentifier = newid()

	insert TransTable(TransID,Description) values (@TransID,'Update CashPostingTable')

	insert TransPostingsTable(TransID, CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 TransID	= @TransID
		,PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where CashPostingID in(select CashPostingID from inserted)

	insert TransPostingsTable(TransID,CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 TransID	= @TransID
		,PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where CashPostingID in(select ParentID from inserted)
	and CashPostingID not in (select CashPostingID from TransPostingsTable where TransID = @TransID)
	
	insert TransPostingsTable(TransID,CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 TransID	= @TransID
		,PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where ParentID in (select ParentID from inserted)
	and CashPostingID not in (select CashPostingID from TransPostingsTable where TransID = @TransID)

	insert TransPostingsTable(TransID,CashPostingID,Debit,Credit,Balance,ParentID,IsWriteOff)
	select
		 TransID	= @TransID
		,PostingID	= CashPostingID
		,Debit		= Debit
		,Credit		= Credit
		,Balance	= Balance
		,ParentID	= ParentID
		,IsWriteOff  = IsWriteOff
	from CashPostingTable
	where ParentID in (select CashPostingID from inserted)
	and CashPostingID not in (select CashPostingID from TransPostingsTable where TransID = @TransID)
	
	insert TransWriteOffTable(TransID,CashPostingID,Debit,Credit,Balance)
	select
		 TransID	= @TransID
		,CashPostingID = ParentID
		,Debit = sum(Debit)
		,Credit = sum(Credit)
		,Balance = sum(Debit) - sum(Credit)
	from TransPostingsTable 
	where TransID = @TransID
	and IsWriteOff = 1
	group by ParentID

	delete from TransPostingsTable where TransID = @TransID and ParentID is not null
	 
	insert TransPostingsTable(TransID,CashPostingID,Debit,Credit,Balance,ParentID)
	select
		 TransID	= @TransID
		,PostingID	= c.CashPostingID
		,Debit		= c.Debit
		,Credit		= c.Credit
		,Balance	= c.Balance
		,ParentID	= c.ParentID
	from TransPostingsTable p,CashPostingTable c
	where TransID = @TransID
	and p.CashPostingID = c.ParentID
	and c.IsWriteOff = 0
	
	insert TransPostingGroupTable(TransID,CashPostingID,Debit,Credit,Balance)
	select
		 TransID = @TransID
		,CashPostingID = isnull(p.ParentID,p.CashPostingID)
		,Debit
		,Credit
		,Balance
	from TransPostingsTable p 
	where p.TransID = @TransID
	
	insert TransSummationTable(TransID,CashPostingID,Debit,Credit)
	select
		 TransID = @TransID
		,CashPostingID
		,Debit = sum(Debit)
		,Credit = sum(Credit)
	from TransPostingGroupTable
	where TransID = @TransID
	group by CashPostingID

	update s set
		s.Debit = s.Debit - w.Credit + w.Debit
	from TransSummationTable s, TransWriteOffTable w
	where s.CashPostingID = w.CashPostingID
	and s.TransID = @TransID
	and w.TransID = @TransID
	
	update s set
		s.Balance = s.Debit - s.Credit
	from TransSummationTable s
	where s.TransID = @TransID
	
	update c set
		 c.AmountCharged = s.Debit
		,c.AmountPaid = s.Credit
		,c.AmountDue =  case when s.Balance > 0 then s.Balance else 0 end
		,c.RefundDue =  case when  s.Balance < 0 then abs(s.Balance) else 0 end
		,c.AllowUpdate = case when s.Balance = 0 then 'N' else 'Y' end
	from CashPostingTable c, TransSummationTable s
	where c.CashPostingID = s.CashPostingID
	and s.TransID = @TransID
	
	insert TransPatientBalancesTable(TransID,PatientID,Balance)
	select
		 TransID	= @TransID
		,PatientID
		,Balance = sum(Credit) - sum(Debit)
	from CashPostingTable c
	where c.PatientID in (select distinct PatientID from inserted)
	 group by c.PatientID
	 	 
	update P set
		 p.Balance = d.Balance
		,p.LastUpdated = getdate()
	from PatientAccountTable p, TransPatientBalancesTable d
	where p.PatientID = d.PatientID
	and d.TransID = @TransID

	delete from TransTable where TransID = @TransID
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerMedicalNotesLogTableAdd ON MedicalNotesLogTable =====
CREATE trigger TriggerMedicalNotesLogTableAdd
on MedicalNotesLogTable
for insert
as
begin
	declare @Log table (LogID			bigint not null primary key
						,AttendanceID	bigint	 not null
						,CategoryID		smallint not null
						,Notes			varchar(8000) not null
						,LogType		char(1)	 not null default('')
						,NoteID			bigint		 null
						,Guid			uniqueidentifier null
						,LogDate		datetime	not null default(getdate())
						,LogUser		sysname		not null default(system_user))

	declare @Groups table(ID			int identity primary key
						,AttendanceID	bigint	 not null
						,CategoryID		smallint not null
						,Exist			bit		 not null default(0)
						,LogID			bigint	 not null
						,NoteID			bigint		 null
						,Guid			uniqueidentifier null)
						
	insert @Log(LogID,AttendanceID,CategoryID,Guid, Notes,LogDate,LogUser)
	select LogID,AttendanceID,CategoryID,Guid,Notes,LogDate,LogUser from inserted
	
	insert @Groups(AttendanceID,CategoryID,LogID)
	select  AttendanceID, CategoryID, LogID = min(LogID)
	from @Log
	group by AttendanceID,CategoryID

	update g set
		g.Guid = l.Guid
	from @Groups g, @Log l
	where g.LogID = l.LogID
	
	update g set
		 g.Exist = 1
		,g.NoteID = n.NoteID
	from @Groups g, MedicalNotesTable n
	where g.AttendanceID = n.AttendanceID
	and g.CategoryID = n.CategoryID
	
	insert MedicalNotesTable(AttendanceID,CategoryID,Notes,Guid,CreatedOn,CreatedBy)
	select 
		 AttendanceID
		,CategoryID
		,Notes = dbo.FnWrapText(Notes,80)
		,Guid
		,LogDate
		,LogUser
	from @Log
	where LogID in (select LogID from @Groups where Exist = 0)

	update g set
		g.NoteID = n.NoteID
	from @Groups g,MedicalNotesTable n
	where g.Guid = n.Guid
	
	 update l set
		l.LogType = 'A'
	 from @Log l, @Groups g
	 where l.LogID = g.LogID
	 and g.Exist = 0
	 
	 update l set
		l.LogType = 'U'
	from @Log l, @Groups g
	where l.LogID = g.LogID
	and g.Exist = 1
		
	 update l set
		l.NoteID = g.NoteID
	 from @Log l, @Groups g
	 where l.AttendanceID = g.AttendanceID
	 and l.CategoryID = g.CategoryID
	
	update n set
		 n.NoteID = l.NoteID
		,LogType = l.LogType
	from MedicalNotesLogTable n, @Log l
	where n.LogID  = l.LogID
	
	update n set
		n.Notes = dbo.FnGetMedicalNotes(n.NoteID)
	from MedicalNotesTable n
	where n.NoteID in (select NoteID from @Groups)
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerMedicalNotesLogTableDelete ON MedicalNotesLogTable =====
CREATE trigger TriggerMedicalNotesLogTableDelete
on MedicalNotesLogTable
for delete
as
begin
	declare	@Logs table(LogID bigint not null primary key, NoteID bigint, LogUser sysname not null, EditUser sysname not null)
	declare @Notes table(NoteID bigint not null primary key)
	declare @NoteLogs table(NoteID bigint not null primary key, Logs int not null default(0))


	declare @Counter int = 0
	
	insert @logs(LogID,NoteID,LogUser,EditUser)
	select LogID,NoteID,LogUser,EditUser = system_user
	from deleted
	
	select
		@Counter = count(1)
	from @logs
	where LogUser != EditUser
	
	if(@Counter != 0)
	begin
		raiserror('Only Creator of a Note is allowed to delete that same Note, Delete Action Refused !!',16,10)
		rollback tran
		return
	end

	Insert @Notes(NoteID)
	select distinct NoteID from @Logs

	Insert @NoteLogs(NoteID,Logs)
	select
		 NoteID
		,Logs = isnull((select count(1) from MedicalNotesLogTable where NoteID = n.NoteID),0)
	from @Notes n

	update n set
		n.Notes = dbo.FnGetMedicalNotes(n.NoteID)
		,n.UpdatedOn = getdate()
		,n.UpdatedBy = system_user
	from MedicalNotesTable n
	where n.NoteID in (select NoteID from @NoteLogs where Logs != 0)

	delete from MedicalNotesTable where NoteID in (select NoteID from @NoteLogs where Logs = 0)

end

GO

-- ===== SQL_TRIGGER: dbo.TriggerMedicalNotesLogTableUpdate ON MedicalNotesLogTable =====
create trigger TriggerMedicalNotesLogTableUpdate
on MedicalNotesLogTable
for update
as
begin
	declare	@data table(LogID bigint not null primary key, LogUser sysname not null, EditUser sysname not null)
	declare @Counter int = 0
	
	insert @data(LogID,LogUser,EditUser)
	select LogID,LogUser,EditUser = system_user
	from inserted
	
	select
		@Counter = count(1)
	from @data
	where LogUser != EditUser
	
	if(@Counter != 0)
	begin
		raiserror('Only Creator of Notes is allowed to make Changes to that same Message, Update Refused !!',16,10)
		rollback tran
		return
	end
	
	update n set
		n.Notes = dbo.FnGetMedicalNotes(n.NoteID)
	from MedicalNotesTable n
	where n.NoteID in (select distinct NoteID from inserted)
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerSystemInfoTableInsertUpdate ON SystemInfoTable =====
create trigger TriggerSystemInfoTableInsertUpdate 
on SystemInfoTable for insert, update as
begin
	declare @Deleted int
	
	select @Deleted = count(1) from deleted
	
	if(@Deleted ! = 0)
	begin
		if((update(CreatedOn)) or (update(CreatedBy)) or (update(UpdatedOn)) or (update(UpdatedBy)))
		begin
			raiserror('User Cannot Update Guid/CreatedOn/CreatedBy/UpdatedOn/UpdatedBy Column(s)',10,1)
			rollback transaction
			return
		end
	end

	update SystemInfoTable set 
		UpdatedBy = system_user
	   ,UpdatedOn = getdate()
	where EnumValue in (select EnumValue from inserted)
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerWardBedsTableDelete ON WardBedsTable =====
CREATE trigger TriggerWardBedsTableDelete
on WardBedsTable for delete
as
begin
	declare @Wards table(WardID int not null primary key)
	declare @BedCounter table(WardID int not null primary key, BedCount int not null)
	declare @Beds table(ID int identity primary key, WardID int not null, Occupied int not null)
	declare @BedTally table(WardID int not null primary key, Occupied int not null)

	
	insert @Wards(WardID)
	select distinct WardID from deleted
	
	insert @BedCounter(WardID,BedCount)
	select WardID, BedCount = count(1) from WardBedsTable
	where WardID in (select WardID from @Wards)	
	group by WardID

	insert @Beds(WardID,Occupied)
	select 
		 WardID
		,Occupied = (case when Occupied = 1 then 1 else 0 end)
	from WardBedsTable
	where WardID in (select WardID from @Wards)	

	insert @BedTally(WardID,Occupied)
	select 
		 WardID
		,Occupied = sum(Occupied)
	from @Beds
	where WardID in (select WardID from @Wards)	
	group by WardID
	
	update wards set
		BedCapacity = d.BedCount
	from wards w, @BedCounter d
	where w.ward_id = d.WardID
	
	update wards set
		BedOccupied = d.Occupied
	from wards w, @BedTally d
	where w.ward_id = d.WardID
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerWardBedsTableInsert ON WardBedsTable =====
CREATE trigger TriggerWardBedsTableInsert
on WardBedsTable for insert
as
begin
	declare @Wards table(WardID int not null primary key)
	declare @BedCounter table(WardID int not null primary key, BedCount int not null)
	
	insert @Wards(WardID)
	select distinct WardID from inserted
	
	insert @BedCounter(WardID,BedCount)
	select WardID, BedCount = count(1) from WardBedsTable
	where WardID in (select WardID from @Wards)	
	group by WardID
	
	update wards set
		BedCapacity = d.BedCount
	from wards w, @BedCounter d
	where w.ward_id = d.WardID
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerWardBedsTableUpdate ON WardBedsTable =====
CREATE trigger TriggerWardBedsTableUpdate
on WardBedsTable for Update
as
begin
	declare @Wards table(WardID int not null primary key)
	declare @BedCounter table(WardID int not null primary key, BedCount int not null)
	declare @Beds table(ID int identity primary key, WardID int not null, Occupied int not null)
	declare @BedTally table(WardID int not null primary key, Occupied int not null)

	insert @Wards(WardID)
	select distinct WardID from inserted

	insert @BedCounter(WardID,BedCount)
	select WardID, BedCount = count(1) from WardBedsTable
	where WardID in (select WardID from @Wards)	
	group by WardID
	
	insert @Beds(WardID,Occupied)
	select 
		 WardID
		,Occupied = (case when Occupied = 1 then 1 else 0 end)
	from WardBedsTable
	where WardID in (select WardID from @Wards)	
	
	insert @BedTally(WardID,Occupied)
	select 
		 WardID
		,Occupied = sum(Occupied)
	from @Beds
	where WardID in (select WardID from @Wards)	
	group by WardID

	update wards set
		BedCapacity = d.BedCount
	from wards w, @BedCounter d
	where w.ward_id = d.WardID
	
	update wards set
		BedOccupied = d.Occupied
	from wards w, @BedTally d
	where w.ward_id = d.WardID
end

GO

-- ===== SQL_TRIGGER: dbo.TriggerWardsUpdate ON wards =====
CREATE trigger TriggerWardsUpdate
on Wards for update
as
begin
	declare @Wards table(WardID int not null primary key)
	
	if ((update(BedCapacity)) or (update(BedOccupied)))
	begin
		insert @Wards(WardID)
		select Ward_ID from inserted
		
		update wards set
			BedEmpty = BedCapacity - BedOccupied
		where ward_id in (select WardID from @Wards)
	end
end

GO

-- ===== SQL_TRIGGER: dbo.TrigSurgeonAdd ON SurgeonTable =====

create trigger TrigSurgeonAdd
on SurgeonTable for insert
as
begin
	update SurgeonTable set
		Fullname = (case when s.EnumValue = 0 then 'Any' else  dbo.ProperCase((case when t.EnumValue = 0 then '' else t.Description + ' ' end) + s.Firstname + isnull(' ' + s.Middlename,'') + ' ' + s.Lastname) end)
	from SurgeonTable s, inserted i, TocTable t
	where s.EnumValue = i.EnumValue
	and s.Toc = t.EnumValue
end

GO

-- ===== SQL_TRIGGER: dbo.TrigSurgeonEdit ON SurgeonTable =====

create trigger TrigSurgeonEdit
on SurgeonTable for update
as
begin
	if(update(Firstname) or update(Middlename) or update(Lastname))
	begin
		update SurgeonTable set
			Fullname = (case when s.EnumValue = 0 then 'Any' else  dbo.ProperCase((case when t.EnumValue = 0 then '' else t.Description + ' ' end) + s.Firstname + isnull(' ' + s.Middlename,'') + ' ' + s.Lastname) end)
		from SurgeonTable s, inserted i, TocTable t
		where s.EnumValue = i.EnumValue
		and s.Toc = t.EnumValue
	end
end

GO

-- ===== SQL_TRIGGER: mch.SupportingTriggerAdd ON SupportingTable =====

create trigger mch.SupportingTriggerAdd
on mch.SupportingTable instead of insert
as
begin
	insert mch.SupportingTable(SupportType, Name,Description,Active,CreatedBy,UpdatedBy,AccessedBy)
	select
		 SupportType
		,Name		 = isnull(Name, replace(Description,' ', '') )
		,Description = isnull(Description, mch.fnSplitCamelCase(Name))
		,Active
		,AccessedBy,AccessedBy,AccessedBy
	from inserted i
end

GO

-- ===== SQL_TRIGGER: mch.SupportingTriggerUpdate ON SupportingTable =====

create trigger mch.SupportingTriggerUpdate
on mch.SupportingTable for update
as
begin
	if (update(CreatedOn) or update(CreatedBy) or update(UpdatedOn) or update(UpdatedBy) or update(AccessedOn) or update(Guid))
	begin
		Raiserror('Cannot Update Field(s) !!',16,10)
		rollback
		return
	end

	if(update(Name) or update(Description))
	begin
		update t set
			 t.Name		 =  isnull(i.Name, replace(i.Description,' ', '')) 
			,t.Description = isnull(i.Description, mch.fnSplitCamelCase(i.Name))
		from  mch.SupportingTable t, inserted i
		where t.Support = i.Support
	end

	update t set
		 t.UpdatedBy = i.AccessedBy
		,t.UpdatedOn = getdate()
		,t.AccessedOn = getdate()
	from  mch.SupportingTable t, inserted i
	where t.Guid = i.Guid
end

GO

-- ===== SQL_TRIGGER: mch.SupportingTypeTriggerAdd ON SupportingTypeTable =====

create trigger mch.SupportingTypeTriggerAdd
on mch.SupportingTypeTable instead of insert
as
begin
	insert mch.SupportingTypeTable(Name,Description,ReadOnly,Active,CreatedBy,UpdatedBy,AccessedBy,Guid)
	select
		 Name		 = isnull(Name, replace(Description,' ', ''))
		,Description = isnull(Description, mch.fnSplitCamelCase(Name))
		,ReadOnly
		,Active
		,AccessedBy,AccessedBy,AccessedBy
		,Guid
	from inserted i
end

GO

-- ===== SQL_TRIGGER: mch.SupportingTypeTriggerUpdate ON SupportingTypeTable =====

create trigger mch.SupportingTypeTriggerUpdate
on mch.SupportingTypeTable for update
as
begin
	if (update(CreatedOn) or update(CreatedBy) or update(UpdatedOn) or update(UpdatedBy) or update(AccessedOn) or update(Guid))
	begin
		Raiserror('Cannot Update Field(s) !!',16,10)
		rollback
		return
	end

	if(update(Name) or update(Description))
	begin
		update t set
			 t.Name		 =  isnull(i.Name, replace(i.Description,' ', '')) 
			,t.Description = isnull(i.Description, mch.fnSplitCamelCase(i.Name))
		from mch.SupportingTypeTable t, inserted i
		where t.SupportType = i.SupportType
	end

	update t set
		 t.UpdatedBy = i.AccessedBy
		,t.UpdatedOn = getdate()
		,t.AccessedOn = getdate()
	from  mch.SupportingTypeTable t, inserted i
	where t.SupportType = i.SupportType
end

GO
