-- ===== SQL_STORED_PROCEDURE: dbo.sp_AcceptInvestigation =====
create proc sp_AcceptInvestigation
	(@InvestigationID		bigint
	,@Success				bit		= 0	   out
	,@Message				nvarchar(500)	= null out)
as
begin
	select @Success = 1, @Message = 'Success'

	begin try
		update Attendance_Service set
			Accepted = 1
			,AcceptedBy = system_user
			,DateAccepted = getdate()
		where Attendance_Service_ID = @InvestigationID
	end try
	begin catch
		select @Success = 0, @Message = error_message()
	end catch

	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_add_attendance =====

CREATE proc sp_add_attendance
(
	 @card_id				bigint
	,@opd_ipd_id			tinyint
	,@attendance_type_id	smallint
	,@start_date			date
	,@start_time			time
	,@verify_code			varchar(50) = null
	,@attendance_id			bigint				output
	,@error_id				int			= 0		output
	,@error_msg				sysname		= null	output
)
as
begin

	declare 
		 @BillingModule int, @Count int = 0, @Length int
		,@StartOfMonth date, @EndOfMonth date, @PatientID int
	
	
	if (len(rtrim(ltrim(@verify_code))) = 0)
	begin
		set @verify_code = '00000'
	end
	
	select
		 @BillingModule = p.Billing_Module_ID
		,@Length = len(@verify_code)
		,@StartOfMonth = convert(date, DATEADD(month, DATEDIFF(month, 0, @start_date), 0))
		,@EndOfMonth = convert(date, DATEADD(d, -1, DATEADD(m, DATEDIFF(m, 0, @start_date) + 1, 0)))
		,@PatientID = c.Patient_ID
	from Patient_Cards c, Payment_Modes p
	where c.Payment_Mode_ID = p.Payment_Mode_ID
	and c.Card_ID = @card_id
	
	if(@BillingModule = 2)
	begin
		if(@verify_code like'%[^0-9]%')
		begin
			select @error_id  = -1, @error_msg = 'Verify Code should be a Numeric Value'
			return -1
		end
		
		if not (@Length in(5,13))
		begin
			select @error_id  = -1, @error_msg = 'Verify Code should be 5 or 13 Characters'
			return -1
		end

		if exists(select Attendance_Type_ID from Attendance_Types where Attendance_Type_ID = @attendance_type_id and OncePerMonth = 1)
		begin
			select
				@Count = count(1)
			from attendance a
			where Patient_ID = @PatientID
			and Billing_Module_ID = 2
			and Attendance_Type_ID = @attendance_type_id
			and Start_Dt between @StartOfMonth and @EndOfMonth

			if(@Count > 0)
			begin
				select @error_id = -1, @error_msg = 'Patient has an existing ANC Attendance for the Month, Action Failed !!!'
				return -1
			end
		end
		
	end
	
	begin try
		insert [attendance]
				   (
					[patient_id]
				   ,[patient_branch_id]
				   ,[card_id]
				   ,[billing_module_id]
				   ,[opd_ipd_id]
				   ,[tariff_code_id]
				   ,[accreditor_id]
				   ,[diagnosis_id]
				   ,[charge_principal]
				   ,[attendance_type_id]
				   ,[outcome_id]
				   ,[start_dt]
				   ,[start_tm]
				   ,[end_dt]
				   ,[status_id]
				   ,payment_mode_id
				   ,verify_code
				   ,card_serial_no
				   ,ward_id
				   ,drug_billing_module_id)
						select
							[patient_id]			= c.patient_id
						   ,[patient_branch_id]		= pt.branch_id
						   ,[card_id]				= c.card_id
						   ,[billing_module_id]		= p.billing_module_id
						   ,[opd_ipd_id]			= @opd_ipd_id
						   ,[tariff_code_id]		= (case @opd_ipd_id when 1 then p.opd_tariff_code_id when 2 then p.ipd_tariff_code_id end)
						   ,[accreditor_id]			= p.accreditor_id
						   ,[diagnosis_id]			= 1
						   ,[charge_principal]		= b.charge_principal
						   ,[attendance_type_id]	= @attendance_type_id
						   ,[outcome_id]			= 1
						   ,[start_dt]				=  @start_date
						   ,[start_tm]				= @start_time
						   ,[end_dt]				=  dateadd(day, b.mature_days, @start_date)
						   ,[status_id]				= 2
						   ,payment_mode_id			= p.payment_mode_id
						   ,verify_code				=  @verify_code
						   ,card_serial_no			= c.card_serial_no
						   ,ward_id					= 0
						   ,drug_billing_module_id	= p.drug_billing_module_id
						from patient_cards c,patients pt, payment_modes p, billing_modules b
						where c.patient_id = pt.patient_id
						and c.payment_mode_id = p.payment_mode_id
						and p.billing_module_id = b.billing_module_id
						and c.card_id = @card_id
						
			select 
				 @attendance_id	= scope_identity()
				,@error_id		= isnull(ERROR_NUMBER(),0)
				,@error_msg		= isnull(ERROR_MESSAGE(),'')
			

				if(@error_id = 0)
				begin
					exec sp_add_startup_services 
							 @attendance_id	= @attendance_id
							,@force_charge	= 0
							,@error_id		= @error_id output
							,@error_msg		= @error_msg output
						
						if (@error_id = -3)
						begin
							set @error_id = 0
						end		
				end
				
			return @attendance_id
			
	end try

	begin catch
			select 
				 @attendance_id	= 0
				,@error_id		= ERROR_NUMBER()
				,@error_msg		= ERROR_MESSAGE()
				
				return @error_id
	end catch

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_add_attendance_page =====

create proc sp_add_attendance_page
(
	 @attendance_id		bigint
	,@image				image
	,@image_id			bigint = 0	output
	,@page_no			int = 0		output
	,@error_number		int = 0		output
	,@error_message		sysname =  null output
)
as
begin

	select 
		 @error_number = 0
		,@error_message = ''
		,@page_no = dbo.get_attendance_next_page_no(@attendance_id)

	begin try
		insert into Attendance_Images(Attendance_ID,Photo, page_no, Description) values
					 (@attendance_id, @image, @page_no, 'Attendance Page')

			select @image_id = scope_identity()
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message(), @image_id = 0
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_add_items_from_req =====
CREATE proc sp_add_items_from_req
(@tran_log_id bigint, @request_id int)
as
begin

declare 
 @product_package_id int, @request_qty int, @chk int
,@invoice_item_id bigint, @bal int, @stock_qty int, @deducted_qty int

	declare csr cursor for
						select	
							 product_package_id 
							,request_qty
						from request_details
						where request_id = @request_id

	open csr

	fetch next from csr into @product_package_id, @request_qty
	while @@FETCH_STATUS = 0
	begin

			select 
				@chk = COUNT(1)
			from vw_inventory_stock v
			where Product_Package_ID = @product_package_id
			and invoice_item_id not in
			(
				select invoice_item_id 
				from item_tran_details 
				where tran_log_id = @tran_log_id
			)

		if (@chk = 1)
		begin
			insert into item_tran_details(tran_log_id,invoice_item_id, Qty)
				select
				  tran_log_id = @tran_log_id
				 ,invoice_item_id = invoice_item_id
				 ,Qty = (case when @request_qty <= v.WareHouse_Qty then @request_qty else v.WareHouse_Qty end)
			from vw_inventory_stock v
			where Product_Package_ID = @product_package_id
			and invoice_item_id not in
			(
				select invoice_item_id 
				from item_tran_details 
				where tran_log_id = @tran_log_id
				)
		end
		
		if (@chk > 1)
		begin
			 declare csr2 cursor for
					select 
						 invoice_item_id
						,v.WareHouse_Qty
					from vw_inventory_stock v
					where Product_Package_ID = @product_package_id
					and invoice_item_id not in
					(
						select invoice_item_id 
						from item_tran_details 
						where tran_log_id = @tran_log_id
					)
				open csr2
				set @bal = @request_qty
				fetch next from csr2 into @invoice_item_id, @stock_qty
				while @@FETCH_STATUS = 0
				begin
							if (@bal > 0)
							begin
								
								select @deducted_qty = (case when @bal <= @stock_qty then @bal else @stock_qty end)
								
								insert into item_tran_details(tran_log_id,invoice_item_id, Qty)
									select
									  tran_log_id = @tran_log_id
									 ,invoice_item_id = invoice_item_id
									 ,Qty = @deducted_qty
								from vw_inventory_stock v
								where Product_Package_ID = @product_package_id
								and Invoice_Item_ID = @invoice_item_id
								and invoice_item_id not in
									(
									select invoice_item_id 
									from item_tran_details 
									where tran_log_id = @tran_log_id
									)
									
								set @bal = @bal - @deducted_qty
							 end
							 
				fetch next from csr2 into @invoice_item_id, @stock_qty	 	
				end
				close csr2
				deallocate csr2
		end

		fetch next from csr into @product_package_id, @request_qty
	end	

	close csr
	deallocate csr

end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_add_startup_services =====

CREATE proc [dbo].[sp_add_startup_services]
(
	 @attendance_id		bigint
	,@force_charge		bit		= 0
	,@error_id			int		= 0		output
	,@error_msg			sysname = null	output
)
as
begin
	 declare 
		  @service_dt			date
		 ,@frq					int
		 ,@tariff_code_id		smallint
		 ,@billing_module_id	smallint
		 ,@allow_update			bit
		 ,@charged				bit
		 ,@check				int
		 ,@patient_id			int
		 ,@AttendanceTypeID		smallint
	
	select 
		@check = count(1)
	from Attendance
	where Attendance_ID = @attendance_id
	
	if (@check = 0)
	begin
		   select 
				 @error_id = -1
				,@error_msg = 'Attendance_id does not exist, Please check and try again'
			
			return @error_id
	end
	
	select 
		 @tariff_code_id	= a.tariff_code_id 
		,@service_dt		= a.start_dt
		,@billing_module_id	= a.Billing_Module_ID
		,@frq				= 1
		,@allow_update		= s.Allow_Update
		,@charged			= p.charged
		,@patient_id		= p.Patient_ID
		,@AttendanceTypeID  = a.Attendance_Type_ID
	from attendance a, Patients p, Attendance_Status S
	where a.Patient_ID = p.Patient_ID
	and a.Status_ID = s.Status_ID
	and a.attendance_id = @attendance_id

	if (@allow_update = 0)
	begin
		   select 
				 @error_id = -2
				,@error_msg = 'Status of Attendance doesnt permit Update'
			
			return @error_id
	end

	begin try	
		delete from Attendance_Service
		where [attendance_id] = @attendance_id
		and	[service_id] in
		(select service_id 
			from patient_startup_services
		where billing_module_id = @billing_module_id
		and AttendanceTypeID = @AttendanceTypeID
		)

		insert attendance_service
		    (attendance_id
			,service_dt
			,service_id
			,frq
			,unit_amt)
				select 
					 attendance_id	= @attendance_id
					,service_dt		= @service_dt
					,service_id		= s.service_id
					,frq			= @frq
					,unit_amt		= s.amt
				from dbo.fn_service_list(@tariff_code_id, @service_dt) s
				where s.service_id in 
					(select service_id 
						from patient_startup_services
					where billing_module_id = @billing_module_id
					and AttendanceTypeID = @AttendanceTypeID
					)
		
			select 
				 @error_id	= isnull(ERROR_NUMBER(),0)
				,@error_msg = isnull(ERROR_MESSAGE(),'')
			
			if (@error_id = 0)
			begin
				update Patients set
				charged = 0
				where Patient_ID = @patient_id
			end
			
			return @error_id
	end try

	begin catch
		select 
			 @error_id  = ERROR_NUMBER()
			,@error_msg = ERROR_MESSAGE()
			
			return @error_id
	end catch
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_AddWardBed =====
create proc sp_AddWardBed
(@WardID int, @BedName sysname, @ErrorNumber int out, @ErrorMessage sysname out)
as
begin
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	begin try
		insert WardBedsTable(WardID, BedName) values (@WardID, @BedName)
	end try
	begin catch
		select @ErrorNumber = error_number(), @ErrorMessage = error_message()	
		return -1
	end catch
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_alterdiagram =====

	CREATE PROCEDURE dbo.sp_alterdiagram
	(
		@diagramname 	sysname,
		@owner_id	int	= null,
		@version 	int,
		@definition 	varbinary(max)
	)
	WITH EXECUTE AS 'dbo'
	AS
	BEGIN
		set nocount on
	
		declare @theId 			int
		declare @retval 		int
		declare @IsDbo 			int
		
		declare @UIDFound 		int
		declare @DiagId			int
		declare @ShouldChangeUID	int
	
		if(@diagramname is null)
		begin
			RAISERROR ('Invalid ARG', 16, 1)
			return -1
		end
	
		execute as caller;
		select @theId = DATABASE_PRINCIPAL_ID();	 
		select @IsDbo = IS_MEMBER(N'db_owner'); 
		if(@owner_id is null)
			select @owner_id = @theId;
		revert;
	
		select @ShouldChangeUID = 0
		select @DiagId = diagram_id, @UIDFound = principal_id from dbo.sysdiagrams where principal_id = @owner_id and name = @diagramname 
		
		if(@DiagId IS NULL or (@IsDbo = 0 and @theId <> @UIDFound))
		begin
			RAISERROR ('Diagram does not exist or you do not have permission.', 16, 1);
			return -3
		end
	
		if(@IsDbo <> 0)
		begin
			if(@UIDFound is null or USER_NAME(@UIDFound) is null) -- invalid principal_id
			begin
				select @ShouldChangeUID = 1 ;
			end
		end

		-- update dds data			
		update dbo.sysdiagrams set definition = @definition where diagram_id = @DiagId ;

		-- change owner
		if(@ShouldChangeUID = 1)
			update dbo.sysdiagrams set principal_id = @theId where diagram_id = @DiagId ;

		-- update dds version
		if(@version is not null)
			update dbo.sysdiagrams set version = @version where diagram_id = @DiagId ;

		return 0
	END
	
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_AssignBed =====

create proc sp_AssignBed
(@BedID int, @AttendanceID bigint,@ErrorNumber int = 0 out, @ErrorMessage sysname = '' out)
as
begin
	declare	@Occupied bit = 0

	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	
	select @Occupied = Occupied from WardBedsTable where BedID = @BedID
	
	if(@Occupied = 1)
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'Bed is Already Occupied, Please Empty Bird First !!'
		return -1
	end
	
	begin try
		update attendance set BedID = @BedID where Attendance_ID = @AttendanceID
		update WardBedsTable set Occupied = 1, AttendanceID = @AttendanceID where BedID = @BedID
	end try
	begin catch
		select @ErrorNumber = error_number(), @ErrorMessage = error_message()
		return -1
	end catch
		return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_admit =====

CREATE proc sp_attendance_admit
(@attendance_id bigint
,@ward_id		int
,@error_number	int		= 0 out
,@error_message sysname ='' out)
as
begin
	select @error_number = 0, @error_message = 'Successful'

	begin try
		update attendance set
			 ward_id = @ward_id
			,Outcome_ID = 2
			,OPD_IPD_ID = 2
		where Attendance_ID = @attendance_id
		
		exec SP_UpdateWards
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_beds_add =====

create proc sp_attendance_beds_add
(@attendance_id bigint, @bed_id int, @start_date datetime
, @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		insert into attendance_beds(attendance_id, bed_id) values (@attendance_id, @bed_id)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_beds_delete =====

create proc sp_attendance_beds_delete
(@attendance_bed_id numeric(30,0), @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		delete from attendance_beds where attendance_bed_id = @attendance_bed_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_beds_update =====

create proc sp_attendance_beds_update
(@attendance_bed_id numeric(30,0), @ending_date datetime, @status_id tinyint
, @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update attendance_beds set
		 ending_date = @ending_date
		,status_id = @status_id
		where attendance_bed_id = @attendance_bed_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_beds_view =====

create proc sp_attendance_beds_view
(@attendance_id bigint)
as
begin
	select 
		 attendance_bed_id = ab.attendance_bed_id
		,Status = bs.remarks
		,BedNo = b.bed_no
		,RoomNo = r.room_no
		,Ward	= w.name
		,Rate = dbo.format#(ab.rate,'#,#.##')
		,DaySpent = dbo.Format_Qty(ab.days)
		,Total  = dbo.format#(ab.amt,'#,#.##')
		,Description = bs.remarks + ' Bedno: ' + b.bed_no + ' In Room: ' + r.room_no + ' Of ' + w.name
		,Range = dbo.format$(ab.start_date,'dd/MMM/yyy') + isnull(' - ' + dbo.format$(ab.ending_date,'dd/MMM/yyy'),'')
		,Payer = pt.description
	from attendance_beds ab, beds b, rooms r, wards w, bed_status bs, payer_types pt
	where ab.bed_id = b.bed_id
	and b.room_id = r.room_id
	and r.ward_id = w.ward_id
	and b.status_id = bs.status_id
	and ab.payer_type_id = pt.payer_type_id
	and ab.attendance_id = @attendance_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_detain =====

CREATE proc sp_attendance_detain
(@attendance_id bigint
,@ward_id		int
,@error_number	int		= 0 out
,@error_message sysname ='' out)
as
begin
	select @error_number = 0, @error_message = 'Successful'

	begin try
		update attendance set
			 ward_id = @ward_id
			,Outcome_ID = 3
			,OPD_IPD_ID = 2
			,Attendance_Type_ID = 3
		where Attendance_ID = @attendance_id
		
		exec SP_UpdateWards
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_diagnosis_notes_update =====

create proc sp_attendance_diagnosis_notes_update
(
	 @attendance_id bigint
	,@notes			varchar(5000)
	,@error_number	int			= 0  out
	,@error_message sysname		= '' out
)
as
begin
	declare @note_id numeric(30), @flag int = 0

	select
		 @error_number = 0
		,@error_message = 'Successfull!!'

	select 
		@flag = count(1)
	from attendance_diagnosis_notes
	where attendance_id = @attendance_id

	if (@flag = 0)
	begin

		begin try
			insert into attendance_diagnosis_notes(attendance_id,notes) values
			(@attendance_id, @notes)
		end try
		begin catch
			select 
				 @error_number = error_number()
				,@error_message = error_message()
		end catch

		return @error_number
	end
	
	select top 1
		@note_id = note_id
	from attendance_diagnosis_notes
	where attendance_id = @attendance_id

	begin try
		update attendance_diagnosis_notes set
			notes = @notes
		where note_id = @note_id
	end try
	begin catch
		select 
			 @error_number = error_number()
			,@error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_diagnosis_notes_view =====
create proc sp_attendance_diagnosis_notes_view
(@attendance_id bigint)
as
begin
	select top 1
		 note_id
		,notes
		,modify_by = n.modify_by + ' ' +  dbo.format$(n.modify_dt, 'dd/MMM/yy  hh:mm tt')
	from attendance_diagnosis_notes n
	where attendance_id = @attendance_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_discharge =====

CREATE proc [dbo].[sp_attendance_discharge]
(@attendance_id bigint
,@discharge_dt	date	= null
,@error_number	int		= 0 out
,@error_message sysname ='' out)
as
begin
	select 
		 @error_number	= 0
		,@error_message = 'Successful'
		,@discharge_dt	= isnull(@discharge_dt, getdate())

	begin try
		update attendance set
			 End_Dt  = CONVERT(date, GETDATE())
			,EndTime  = CONVERT(time, GETDATE())
			,Outcome_ID = 1
			,Status_ID = 1
		where Attendance_ID = @attendance_id
		
		exec SP_UpdateWards
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_drug_admin_add =====
create proc sp_attendance_drug_admin_add
(
	 @attendance_id			bigint
	,@admin_dt				datetime
	,@product_package_id	int
	,@qty					int
	,@dose					varchar(50)
	,@error_number			int		= 0  out
	,@error_message			sysname = '' out
)
as
begin
	select @error_number = 0, @error_message = 'Successful'

	begin try
		insert into attendance_drug_admin(attendance_id,admin_dt,product_package_id,qty,dose)
		values (@attendance_id, @admin_dt, @product_package_id, @qty, @dose)
	end try
	begin catch
		select 
			 @error_number = error_number()
			,@error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_drug_admin_available =====
CREATE proc sp_attendance_drug_admin_available
(@attendance_id bigint)
as
begin
	select 
		product_package_id = i.product_package_id
		,description = pt.Name + ' ' + isnull( '(' + i.usage + ')','')
	from inventory i, attendance a, Product_Packages pp, Product_Types pt
	where i.tran_log_id = a.tran_log_id
	and i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and a.attendance_id = @attendance_id
	and i.product_package_id not in (select product_package_id 
									 from attendance_product_requests 
									 where attendance_id = @attendance_id)
	union all
	select
		 product_package_id = r.product_package_id
		,description = pt.Name + ' ' + isnull('(' + r.dosage + ')','')
	from attendance_product_requests r, Product_Packages pp, Product_Types pt
	where r.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and r.attendance_id = @attendance_id		  
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_drug_admin_view =====
create proc sp_attendance_drug_admin_view
(@attendance_id bigint)
as
begin
	select
		*
	from dbo.fn_attendance_drug_admin(@attendance_id)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_drug_request_delete =====
create proc sp_attendance_drug_request_delete
(@request_id numeric(30), @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		delete from  attendance_product_requests where request_id = @request_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_fluids_data =====

create proc sp_attendance_fluids_data
(@id numeric(38))
as
begin
	select
		 id
		,attendance_id
		,fluid_type_id
		,intake_dt
		,intake_amt
		,urine_tm
		,urine_amt
	from attendance_fluids
	where id = @id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_fluids_process =====

create proc sp_attendance_fluids_process
(@action		char(1)		= 'I'
,@id			numeric(38) = 0
,@attendance_id bigint
,@fluid_type_id	int
,@intake_dt		datetime
,@intake_amt	float
,@urine_tm		time
,@urine_amt		float
,@error_number	int		= 0  out
,@error_message sysname = '' out)
as
begin

	select @error_number = 0, @error_message = 'Successfull !'

	begin try
		if (@action = 'I')
		begin
			insert into attendance_fluids(attendance_id,fluid_type_id,intake_dt,intake_amt,urine_tm, urine_amt) values
			(@attendance_id, @fluid_type_id, @intake_dt, @intake_amt, @urine_tm, @urine_amt)
		end

		if (@action = 'U')
		begin
			update attendance_fluids set
			  attendance_id = @attendance_id
			 ,fluid_type_id = @fluid_type_id
			 ,intake_dt = @intake_dt
			 ,intake_amt = @intake_amt
			 ,urine_tm = @urine_tm
			 ,urine_amt = @urine_amt
			where id = @id
		end

		if (@action = 'D')
		begin
			delete from attendance_fluids where id = @id
		end	
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_fluids_view =====

create proc sp_attendance_fluids_view
(@attendance_id bigint)
as
begin
	select
		 Id			 = a.id
		,DateTime    = dbo.format$(a.intake_dt,'dd/MM/yy')
		,[Time]		 = dbo.format$(a.intake_dt,'hh:mm tt')
		,InFluid	 = f.description
		,InAmount	 = convert(varchar(20),a.intake_amt) + ' mls'
		,SnTime		 = dbo.format$(a.suction_tm,'hh:mm tt')
		,SnAmount	 = convert(varchar(20),a.suction_amt) + ' mls'
		,SnColor	 = sc.description
		,UrTime		 = (case when a.urine_amt is null then '' else dbo.format$(a.urine_tm,'hh:mm tt') end)
		,UrAmount	 = convert(varchar(20),a.urine_amt) + ' mls'
		,SlTime		 = dbo.format$(a.stool_tm,'hh:mm tt')
		,SlAmount	 = convert(varchar(20),a.stool_amt) + ' mls'
		,SlColor	 = stc.description
		,Btn1		 = convert(sysname,'...')
		,Btn2		 = convert(sysname,'.X.')
	from attendance_fluids a, fluid_types f, qcolors sc, qcolors stc
	where a.fluid_type_id = f.fluid_type_id
	and a.attendance_id = a.attendance_id
	and a.suction_color_id = sc.color_id
	and a.stool_color_id = stc.color_id
	and a.attendance_id = @attendance_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_lab_results_update =====

CREATE proc sp_attendance_lab_results_update
(
	 @at_service_id bigint
	,@template_id	int
	,@result		varchar(300)
	,@comments		varchar(500)	=  null
	,@error_number	int				= 0		out
	,@error_message sysname			= ''	out
)
as
begin
	declare @result_id numeric(30)

	select 
		@result_id = result_id
	from attendance_service_results
	where attendance_service_id = @at_service_id
	and template_id = @template_id

	if (@result_id is null)
	begin
		begin try
			 insert attendance_service_results
				   (attendance_service_id,template_id,result,comments)
			 values(@at_service_id, @template_id, @result, @comments)

			 exec sp_service_result_options_update2 @description = @result, @TemplateID = @template_id

		end try
		begin catch
			select @error_message = error_message(), @error_number = error_number()
		end catch
	end
	else
	begin
		begin try
			update attendance_service_results set
				 result = @result
				,comments = @comments
		where result_id = @result_id

					 exec sp_service_result_options_update2 @description = @result, @TemplateID = @template_id

		end try
		begin catch
			select @error_message = error_message(), @error_number = error_number()
		end catch
	end
	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_lab_results_view =====
CREATE proc sp_attendance_lab_results_view
(@attendance_id bigint)
as
begin
	select
			 display_id
			,Accepted	= t.Accepted
			,Date		= dbo.format$(t.date,'dd-MMM-yy')
			,Test		= t.description
			,Result		= t.result
			,Normal		= t.normal
			,Units		= t.units
			,Comments	= t.comments
			,result_id
			,at_service_id
			,template_id
			,service_id
			,SortOrder
			,CreatedBy = t.CreatedBy
			,CreatedOn = dbo.format$(t.CreatedOn,'dd-MMM-yy HH:mm tt')
	from dbo.fn_attendance_service_results(@attendance_id) t
	--order by service_id, SortOrder
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_nurse_notes_add =====
CREATE proc sp_attendance_nurse_notes_add
(
	 @attendance_id bigint
	,@note_dt		datetime
	,@note			varchar(5000)
	,@error_number	int		= 0	 out
	,@error_message sysname = '' out
)
as
begin
	begin try
		insert into attendance_nurse_notes(attendance_id, note_dt, note) values (@attendance_id, @note_dt, @note)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_nurse_notes_view =====
CREATE proc sp_attendance_nurse_notes_view
(@attendance_id bigint)
as
begin
	select
		 note_id
		,Date		= dbo.format$(n.note_dt,'dd/MMM/yyyy')
		,Time		= dbo.format$(n.note_dt,'hh:mm tt')
		,Note		= n.note
		,Nurse		= convert(varchar(500), n.create_by 
							-- + '  ' +  dbo.format$(n.create_dt, 'dd/MM/yyyy hh:mm tt')
							)
		,Facility	= b.name
		,btn		= convert(sysname,' ')
	from attendance_nurse_notes n, facility_branches b
	where n.branch_id = b.branch_id
	and n.attendance_id = @attendance_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_product_requests_add =====

CREATE proc sp_attendance_product_requests_add
(
	 @attendance_id			bigint
	,@product_package_id	int
	,@dosage				varchar(300)	= null
	,@qty					int				= 1
	,@physician_id			int				= null
	,@request_date			date			= null
	,@error_number			int				= 0  out
	,@error_message			sysname			= '' out
)
as
begin
	declare @Count int = 0, @StartOfMonth date, @EndOfMonth date, @PatientID int
	
	select 
		 @error_number = 0
		,@error_message = 'Successful !!'
		,@request_date = isnull(@request_date, getdate())
		

	select
		 @StartOfMonth = convert(date, DATEADD(month, DATEDIFF(month, 0, @request_date), 0))
		,@EndOfMonth = convert(date, DATEADD(d, -1, DATEADD(m, DATEDIFF(m, 0, @request_date) + 1, 0)))
		,@PatientID = a.Patient_ID
	from Attendance a
	where a.Attendance_ID = @attendance_id

		
	select @Count = count(1) from attendance_diagnosis where Attendance_ID = @attendance_id
	
	if(@Count = 0)
	begin
		select @error_number = -1, @error_message = 'Please Enter Diagnosis Before Prescribing Drugs !!'
		return -1
	end

	if exists(select ProductPackageID from MonthlyProductPackageTable where ProductPackageID = @product_package_id)
	begin
		select
			@Count = count(1)
		from attendance_product_requests r, attendance a
		where r.attendance_id = a.Attendance_ID
		and r.product_package_id = @product_package_id
		and a.Patient_ID  = @PatientID
		and r.request_date between @StartOfMonth and @EndOfMonth

		if(@Count > 0)
		begin
			select @error_number = -1, @error_message = 'Drug already given this Month, Action Failed !!!'
			return -1
		end
	end

	begin try
			  insert attendance_product_requests(attendance_id
												,product_package_id
												,qty
												,dosage
												,request_date
												,physician_id
												,branch_id)

										  values(@attendance_id
												,@product_package_id
												,@qty
												,@dosage
												,@request_date
												,@physician_id
												,1)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_product_requests_add2 =====

CREATE proc sp_attendance_product_requests_add2
(
	 @attendance_id			bigint
	,@product_package_id	int
	,@Dose					varchar(256)	= ''
	,@Frequency				int				= 0
	,@Days					int				= 0
	,@StartTime				datetime		= null
	,@request_date			date			= null
	,@RequestID				numeric(30)		= 0
	,@error_number			int				= 0  out
	,@error_message			sysname			= '' out
)
as
begin
	declare 
	 @Count int = 0
	,@Dosage varchar(300) = null
	,@qty int = 1
	,@DayHrs nvarchar(50)
	,@EndingDate datetime
	,@StartOfMonth date, @EndOfMonth date, @PatientID int

	select 
		 @error_number = 0
		,@error_message = 'Successful !!'
		,@request_date = isnull(@request_date, getdate())
		,@EndingDate = DATEADD(day,@days,@StartTime)


	select
		 @StartOfMonth = convert(date, DATEADD(month, DATEDIFF(month, 0, @request_date), 0))
		,@EndOfMonth = convert(date, DATEADD(d, -1, DATEADD(m, DATEDIFF(m, 0, @request_date) + 1, 0)))
		,@PatientID = a.Patient_ID
	from Attendance a
	where a.Attendance_ID = @attendance_id

		
	select @Count = count(1) from attendance_diagnosis where Attendance_ID = @attendance_id

	if(@Count = 0)
	begin
		select @error_number = -1, @error_message = 'Please Enter Diagnosis Before Prescribing Drugs !!'
		return -1
	end

	if exists(select ProductPackageID from MonthlyProductPackageTable where ProductPackageID = @product_package_id)
	begin
		select
			@Count = count(1)
		from attendance_product_requests r, attendance a
		where r.attendance_id = a.Attendance_ID
		and r.product_package_id = @product_package_id
		and a.Patient_ID  = @PatientID
		and r.request_date between @StartOfMonth and @EndOfMonth

		if(@Count > 0)
		begin
			select @error_number = -1, @error_message = 'Drug already given this Month, Action Failed !!!'
			return -1
		end
	end

	select @DayHrs = case @Days when  0 then '' when 1 then ' X 24HRS' when 2 then 'X 48HRS' else ' X ' + cast(@days as nvarchar(20)) + ' Days' end
	


		select 
			@Dosage = @Dose + (case when EnumValue = -1 then '' else  ' ' + Code end ) + @DayHrs
		from DosageFreqencyTable
		where EnumValue = @Frequency


	begin try

	if(@RequestID = 0)
	begin
			  insert attendance_product_requests(
						attendance_id
						,product_package_id
						,qty
						,dosage
						,request_date
						,Dose
						,Frequency
						,Days
						,EffectDate
						,EndingDate
						,branch_id
						)

					values(
						 @attendance_id
						,@product_package_id
						,@qty
						,@dosage
						,@request_date
						,@Dose
						,@Frequency
						,@Days
						,@StartTime
						,@EndingDate
						,1
						)
	end

	if(@RequestID != 0)
	begin
		update attendance_product_requests set
			 dosage = @dosage
			,request_date = @request_date
			,Dose = @Dose
			,Frequency = @Frequency
			,Days = @Days
			,EffectDate = @StartTime
		where request_id = @RequestID
											
	 end

	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_product_requests_add3 =====

create proc sp_attendance_product_requests_add3
(
	 @attendance_id			bigint
	,@product_package_id	int
	,@Dose					varchar(256)	= ''
	,@Frequency				int				= 0
	,@Days					int				= 0
	,@Qty					int				= 1
	,@StartTime				datetime		= null
	,@request_date			date			= null
	,@RequestID				numeric(30)		= 0
	,@error_number			int				= 0  out
	,@error_message			sysname			= '' out
)
as
begin
	declare 
	 @Count int = 0
	,@Dosage varchar(300) = null
	,@DayHrs nvarchar(50)
	,@EndingDate datetime

	select 
		 @error_number = 0
		,@error_message = 'Successful !!'
		,@request_date = isnull(@request_date, getdate())
		,@EndingDate = DATEADD(day,@days,@StartTime)

		
	select @Count = count(1) from attendance_diagnosis where Attendance_ID = @attendance_id

	if(@Count = 0)
	begin
		select @error_number = -1, @error_message = 'Please Enter Diagnosis Before Prescribing Drugs !!'
		return -1
	end

	select @DayHrs = case @Days when  0 then '' when 1 then ' X 24HRS' when 2 then 'X 48HRS' else ' X ' + cast(@days as nvarchar(20)) + ' Days' end
	


		select 
			@Dosage = @Dose + (case when EnumValue = -1 then '' else  ' ' + Code end ) + @DayHrs
		from DosageFreqencyTable
		where EnumValue = @Frequency


	begin try

	if(@RequestID = 0)
	begin
			  insert attendance_product_requests(
						attendance_id
						,product_package_id
						,qty
						,dosage
						,request_date
						,Dose
						,Frequency
						,Days
						,EffectDate
						,EndingDate
						,branch_id
						)

					values(
						 @attendance_id
						,@product_package_id
						,@Qty
						,@dosage
						,@request_date
						,@Dose
						,@Frequency
						,@Days
						,@StartTime
						,@EndingDate
						,1
						)
	end

	if(@RequestID != 0)
	begin
		update attendance_product_requests set
			 dosage = @dosage
			,request_date = @request_date
			,Dose = @Dose
			,Frequency = @Frequency
			,Days = @Days
			,EffectDate = @StartTime
			,qty		= @Qty
		where request_id = @RequestID
											
	 end

	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_product_requests_Get =====

CREATE proc sp_attendance_product_requests_Get
(@RequestID numeric(30))
as
begin
	select
		 RequestID			= r.request_id
		,AttendanceID		= r.attendance_id
		,ProductPackageID	= r.product_package_id
		,Dose				= case when r.Dose ='' then  '---' else r.Dose end
		,Frequency			= case when r.Frequency = -1 then 0 else r.Frequency end
		,Days				= r.Days
		,StartTime			= r.EffectDate
		,RequestDate		= r.request_date
		,ProductDescription = p.Name
		,Qty				= r.qty
		,CategoryID			= s.Category_ID
	from attendance_product_requests r, Product_Packages k, Product_Types t, Products p, Product_SubCategory s
	where r.product_package_id = k.Product_Package_ID
	and k.Product_Type_ID = t.Product_Type_ID
	and t.Product_ID = p.Product_ID
	and p.SubCategory_ID = s.SubCategory_ID
	and r.request_id = @RequestID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_service_requests_add =====

CREATE proc sp_attendance_service_requests_add
(@attendance_id bigint, @service_id int
, @physician_id int = null, @request_date date =  null
, @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select 
	 @error_number = 0
	,@error_message = 'Successful !!'
	,@request_date = isnull(@request_date, getdate())

	begin try
		insert into  attendance_service_requests(attendance_id,service_id, request_date,physician_id) 
										values(@attendance_id,@service_id, @request_date,@physician_id)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_service_requests_delete =====

create proc sp_attendance_service_requests_delete
(@request_id bigint, @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		delete from  attendance_service_requests where request_id = @request_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_service_requests_update =====

create proc sp_attendance_service_requests_update
(@request_id bigint,  @service_id int, @request_date date
,@physician_id int , @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update attendance_service_requests set 
			 service_id   = @service_id
			,request_date = @request_date
			,physician_id = @physician_id
		where request_id  = @request_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_service_requests_view =====
CREATE proc [dbo].[sp_attendance_service_requests_view]
(@attendance_id bigint
,@group_id int = 0
,@search varchar(100) = '')
as
begin
	select
		 request_id = a.request_id
		,RequestOn = dbo.format$(a.request_date ,'dd/MMM/yyyy')
		,service_id = s.Service_ID
		,[Group]	= sg.name	
		,Category	= sc.Description
		,Description = s.description  + '  (' + s.Code + ')'
		,Physician	 = (select  ph.name + '  (' + ph.code + ')' from physicians ph where physician_id = a.physician_id)
		,Facility	= fb.Name
		,btnModify = convert(varchar(50),'Modify')
		,btnDelete = convert(varchar(50),'Delete')
		,allowUpdate = u.Allow_Update
		,CreatedOn = dbo.format$(a.created_on ,'dd/MMM/yyyy  hh:mm tt')
		,CreatedBy = a.created_by
		,btn	 = convert(sysname,'  ')
	from attendance_service_requests a, Service_List s, service_groups sg
	, attendance t, Attendance_Status u, Service_Category sc, Facility_Branches fb
	where a.service_id = s.Service_ID
	and a.attendance_id = t.Attendance_ID
	and t.Status_ID = u.Status_ID
	and s.Category_ID = sc.Category_ID
	and sc.Group_ID = sg.Group_ID
	and a.branch_id = fb.Branch_ID
	and a.attendance_id = @attendance_id
	and (case @group_id when 0 then 0 else sg.Group_ID end) = @group_id
	and s.Description like '%' + @search + '%'
	order by a.request_date, s.description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_service_requests_view_available =====

CREATE proc sp_attendance_service_requests_view_available
(@attendance_id bigint
,@request_date date
,@group_id int = 0
,@search varchar(100) = '')
as
begin

	declare @tariff_code_id smallint

	select 
		@tariff_code_id = tariff_code_id 
	from attendance	
	where attendance_id = @attendance_id

	select top 20
		 service_id  = sl.Service_ID
		,[Group]	 = sl.Group_Desc	
		,Category	 = sl.Category_Desc
		,Description = sl.Description + '(' + sl.Code + ')'
		,Rate		 = dbo.format#(sl.Amt,'#.##')
		,Payer		 = dbo.get_service_payer(@attendance_id, sl.Service_ID)
		,btnAdd		 = convert(varchar(50), '  ')
	from dbo.fn_service_list(@tariff_code_id, @request_date) sl
	where sl.Group_ID = @group_id
	and sl.Service_ID not in (select service_id 
								from attendance_service_requests 
								where attendance_id = @attendance_id
								and request_date = @request_date)
	and sl.Description 	like '%' + @search + '%'
	order by sl.description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_service_result_update =====
create proc sp_attendance_service_result_update
(
	 @attendance_service_id bigint
	,@result		varchar(300)
	,@normal		varchar(300) = null
	,@remarks		varchar(300) = null
	,@error_number	int = 0			out
	,@error_message sysname = null out
)
as
begin

	select @error_number = 0, @error_message = ''

	begin try
		update Attendance_Service set
			result = @result
			,normal = @normal
			,remarks =@remarks
		where Attendance_Service_ID = @attendance_service_id
	end try
	begin catch
		select
			 @error_number = error_number()
			,@error_message = error_message()
	end catch

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_sliding_process =====

create proc sp_attendance_sliding_process
(@action		char(1)		= 'I'
,@scaling_id	numeric(38) = 0
,@attendance_id bigint
,@scaling_dt	datetime
,@mmol			float
,@units			float
,@remarks		varchar(300) =  null
,@error_number	int			 = 0  out
,@error_message sysname		 = '' out)
as
begin

	select @error_number = 0, @error_message = 'Successfull !'

	begin try
		if (@action = 'I')
		begin
			insert into attendance_sliding_scales(attendance_id, scaling_dt, mmol, units, remarks) values
			(@attendance_id, @scaling_dt, @mmol, @units, @remarks)
		end

		if (@action = 'U')
		begin
			update attendance_sliding_scales set
			   attendance_id	= @attendance_id
			  ,scaling_dt		= @scaling_dt
			  ,mmol				= @mmol
			  ,units			= @units
			  ,remarks			= @remarks
			where scaling_id = @scaling_id
		end

		if (@action = 'D')
		begin
			delete from attendance_sliding_scales where scaling_id = @scaling_id
		end	
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_sliding_scales_data =====

create proc sp_attendance_sliding_scales_data
(@scaling_id numeric(38))
as
begin
	select
		 scaling_id
		,attendance_id 
		,scaling_dt
		,mmol
		,units
		,remarks
	from attendance_sliding_scales
	where scaling_id = @scaling_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_sliding_scales_view =====

create proc sp_attendance_sliding_scales_view
(@attendance_id bigint)
as
begin
	select
		 ScaleId	= s.scaling_id
		,ScaleDt	= dbo.format$(s.scaling_dt,'dd/MM/yyyy')
		,ScaleTm	= dbo.format$(s.scaling_dt,'hh:mm tt')
		,Mmol		= convert(varchar(20),s.mmol) + ' mmol/L'
		,Units		= convert(varchar(20),s.units) + ' Units'
		,Remarks	= s.remarks
		,Btn1		= convert(sysname,'...')
		,Btn2		= convert(sysname,'.X.')
	from attendance_sliding_scales s, attendance a
	where s.attendance_id = a.attendance_id
	and a.patient_id in (select patient_id from attendance where attendance_id = @attendance_id)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_symptoms_add =====

create proc sp_attendance_symptoms_add
(@attendance_id bigint, @symptom_id int, @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		insert into  attendance_symptoms(attendance_id,symptom_id) values(@attendance_id,@symptom_id)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_symptoms_add2 =====

create proc sp_attendance_symptoms_add2
(@attendance_id bigint, @symptom_id int,@CreatedOn datetime, @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		insert into  attendance_symptoms(attendance_id,symptom_id,created_on) values(@attendance_id,@symptom_id,@CreatedOn)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_symptoms_delete =====

create proc sp_attendance_symptoms_delete
(@attendance_symptom_id bigint, @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		delete from  attendance_symptoms where id = @attendance_symptom_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_symptoms_notes_update =====

create proc sp_attendance_symptoms_notes_update
(
	 @attendance_id bigint
	,@notes			varchar(5000)
	,@error_number	int			= 0  out
	,@error_message sysname		= '' out
)
as
begin
	declare @note_id numeric(30), @flag int = 0

	select
		 @error_number = 0
		,@error_message = 'Successfull!!'

	select 
		@flag = count(1)
	from attendance_symptoms_notes
	where attendance_id = @attendance_id

	if (@flag = 0)
	begin

		begin try
			insert into attendance_symptoms_notes(attendance_id,notes) values
			(@attendance_id, @notes)
		end try
		begin catch
			select 
				 @error_number = error_number()
				,@error_message = error_message()
		end catch

		return @error_number
	end
	
	select top 1
		@note_id = note_id
	from attendance_symptoms_notes
	where attendance_id = @attendance_id

	begin try
		update attendance_symptoms_notes set
			notes = @notes
		where note_id = @note_id
	end try
	begin catch
		select 
			 @error_number = error_number()
			,@error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_symptoms_notes_view =====
create proc sp_attendance_symptoms_notes_view
(@attendance_id bigint)
as
begin
	select top 1
		 note_id
		,notes
		,modify_by = n.modify_by + ' ' +  dbo.format$(n.modify_dt, 'dd/MMM/yy  hh:mm tt')
	from attendance_symptoms_notes n
	where attendance_id = @attendance_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_symptoms_update =====

create proc sp_attendance_symptoms_update
(@attendance_symptom_id bigint,  @symptom_id int, @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update attendance_symptoms set symptom_id = @symptom_id where id = @attendance_symptom_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_symptoms_view =====

CREATE proc sp_attendance_symptoms_view
(@attendance_id bigint, @search varchar(100) = '')
as
begin
	select
		 id = a.id
		,symptom_id = s.symptom_id
		,Description = s.description
		,btnModify = convert(varchar(50),'Modify')
		,btnDelete = convert(sysname, '<<')
		,allowUpdate = u.Allow_Update
		,CreatedOn = dbo.format$(a.created_on ,'dd/MMM/yyyy')
		,CreatedBy = a.created_by + ' @ ' +  dbo.format$(a.created_on ,'hh:mm tt')
	from attendance_symptoms a, symptoms s, attendance t, Attendance_Status u
	where a.symptom_id = s.symptom_id
	and a.attendance_id = t.Attendance_ID
	and t.Status_ID = u.Status_ID
	and a.attendance_id = @attendance_id
	and s.description like '%' + @search + '%'
	order by description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_symptoms_view_available =====

CREATE proc dbo.sp_attendance_symptoms_view_available
(@attendance_id bigint, @search varchar(100) = '')
as
begin
	select
		 symptom_id
		,Description
		,btnAdd = convert(sysname, '   ')
	from symptoms
	where symptom_id not in (select symptom_id from attendance_symptoms where attendance_id = @attendance_id)
	and symptom_id > 0
	and description like '%' + @search + '%'
	order by description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_transfer_out =====
CREATE proc [dbo].[sp_attendance_transfer_out]
(@attendance_id			bigint
,@transfer_dt			date
,@transfer_facility_id	int
,@error_number			int		= 0 out
,@error_message			sysname ='' out)
as
begin
	select 
		 @error_number	= 0
		,@error_message = 'Successful'
		,@transfer_dt	= isnull(@transfer_dt, getdate())

	begin try
		update attendance set
			 --End_Dt  = @transfer_dt
			  End_Dt  = CONVERT(date, getdate())
			 ,EndTime = CONVERT(time, getdate())
			 ,transfer_facility_id = @transfer_facility_id
			,Outcome_ID = 4
			,Status_ID = 1
		where Attendance_ID = @attendance_id
		
		exec SP_UpdateWards
		
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_treatment_notes_add =====

create proc sp_attendance_treatment_notes_add
(
	 @attendance_id bigint
	,@note_dt		datetime
	,@note			varchar(8000)
	,@error_number	int		= 0	 out
	,@error_message sysname = '' out
)
as
begin
	begin try
		insert into attendance_treatment_notes(attendance_id, note_dt, note) values (@attendance_id, @note_dt, @note)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_treatment_notes_update =====

create proc sp_attendance_treatment_notes_update
(
	 @note_id		numeric(30)
	,@note			varchar(8000)
	,@error_number	int		= 0	 out
	,@error_message sysname = '' out
)
as
begin
	begin try
		update attendance_treatment_notes set
			note = @note
		where note_id = @note_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_treatment_notes_view =====

create proc sp_attendance_treatment_notes_view
(@attendance_id bigint)
as
begin
	select
		 note_id
		,Date		= dbo.format$(n.note_dt,'dd/MMM/yyyy')
		,Time		= dbo.format$(n.note_dt,'hh:mm tt')
		,Note		= n.note
		,Clinician	= convert(varchar(500), n.create_by + '  ' +  dbo.format$(n.create_dt, 'dd/MM/yyyy hh:mm tt'))
		,Facility	= b.name
		,btn		= convert(sysname,' ')
	from attendance_treatment_notes n, facility_branches b
	where n.branch_id = b.branch_id
	and n.attendance_id = @attendance_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_vital_date_add =====
CREATE proc sp_attendance_vital_date_add
( 
  @attendance_id	bigint
 ,@value_date		datetime =  null
 ,@date_id			numeric(30,0) out
 ,@error_number		int = 0  out
 ,@error_message	sysname= '' out)
as
begin
	
	select @error_number = 0, @error_message = 'Successful !!'

	set @value_date = isnull(@value_date, getdate())

	begin try
		insert into attendance_vital_dates(attendance_id,value_date) values (@attendance_id, @value_date)
		set @date_id = scope_identity()
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_vital_sign_add =====

create proc sp_attendance_vital_sign_add
(
 @date_id numeric(30,0)
,@vital_id tinyint
,@value float
,@error_number int = 0  out
,@error_message sysname= '' out)
as
begin
	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		insert into attendance_vital_signs(date_id,vital_id,value) values (@date_id, @vital_id, @value)
		set @date_id = scope_identity()
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_vital_sign_add_pressure =====
CREATE proc sp_attendance_vital_sign_add_pressure
(
	 @attendance_id		bigint
	,@value_date		datetime =  null
	,@syst_value		float
	,@dias_value		float
	,@error_number		int = 0  out
	,@error_message		sysname= '' out
)
as
begin
	declare  
		 @date_id			numeric(30,0)
		,@syst_vital_id		tinyint = 7
		,@dias_vital_id		tinyint = 8

	select @error_number = 0, @error_message = 'Successful !!'

	exec sp_attendance_vital_date_add 
		 @attendance_id = @attendance_id
		,@value_date    = @value_date
		,@date_id	    = @date_id		 out
		,@error_number  = @error_number	 out
		,@error_message = @error_message out

	if (@error_number != 0)
	begin
		return @error_number
	end

	exec sp_attendance_vital_sign_add
		 @date_id		= @date_id
		,@vital_id		= @syst_vital_id
		,@value			= @syst_value
		,@error_number  = @error_number	out
		,@error_message = @error_message out

	exec sp_attendance_vital_sign_add
		 @date_id		= @date_id
		,@vital_id		= @dias_vital_id
		,@value			= @dias_value
		,@error_number  = @error_number	out
		,@error_message = @error_message out

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_vital_sign_add_single =====

CREATE proc sp_attendance_vital_sign_add_single
(
	 @attendance_id		bigint
	,@value_date		datetime =  null
	,@vital_id			tinyint
	,@value				float
	,@error_number		int = 0  out
	,@error_message		sysname= '' out
)
as
begin
	declare  @date_id numeric(30,0)
	select @error_number = 0, @error_message = 'Successful !!'

	exec sp_attendance_vital_date_add 
		 @attendance_id = @attendance_id
		,@value_date    = @value_date
		,@date_id	    = @date_id		 out
		,@error_number  = @error_number	 out
		,@error_message = @error_message out

	if (@error_number != 0)
	begin
		return @error_number
	end

	exec sp_attendance_vital_sign_add
		 @date_id		= @date_id
		,@vital_id		= @vital_id
		,@value			= @value
		,@error_number  = @error_number	out
		,@error_message = @error_message out

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_vital_sign_delete =====

create proc sp_attendance_vital_sign_delete
( @sign_id			numeric(30,0)
 ,@error_number		int = 0  out
 ,@error_message	sysname= '' out)
 as
 begin
	declare @date_id numeric(30,0)
	select @error_number = 0, @error_message = 'Successful !!'

	select 
		@date_id = date_id
	from attendance_vital_signs
	where sign_id = @sign_id

	begin try
		delete from  attendance_vital_dates where date_id = @date_id
		set @date_id = scope_identity()
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
	
 end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_vital_signs_last_view =====

--exec sp_bill_general_visits_view 31941
--go

CREATE proc [dbo].[sp_attendance_vital_signs_last_view]
(@attendance_id bigint)
as
begin
		select
		  vital_id = vs.Vital_ID
		 ,VitalSign = vs.Name
		 ,Reading =  (case when dbo.fn_attendance_vital_sign_last_value(@attendance_id, vs.vital_id) = 0 then 'Never Checked'
						else convert(varchar(20), dbo.fn_attendance_vital_sign_last_value(@attendance_id, vs.vital_id)) + ' ' +  vs.Symbol
						end)
		 ,LastChecked =  (case when dbo.fn_attendance_vital_sign_last_date(@attendance_id, vs.vital_id) is null then 'N/A'
						else dbo.format$(dbo.fn_attendance_vital_sign_last_date(@attendance_id, vs.vital_id),'dd/MMM/yy  hh:mm tt')
						end)
							+
						(case when dbo.fn_attendance_vital_sign_last_reader(@attendance_id, vs.vital_id) is null then ''
						else ' By ' + dbo.fn_attendance_vital_sign_last_reader(@attendance_id, vs.vital_id)
						end)
		--,btnupdate = 'Update ' + vs.Name
		--,btnhistory = 'View ' + vs.Name + ' History'

		,btnupdate = convert(sysname, '   ')
		,btnhistory = convert(sysname, '   ')

		,chkupdate = dbo.fn_has_menu_permit(21,default,'Update')
		,legend		=  vs.Name  + ' Measured in ' + vs.Symbol
		from Vital_Signs vs
		where allow_view = 1	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_vital_signs_view =====
create proc sp_attendance_vital_signs_view
(@attendance_id bigint, @vital_id tinyint)
as
begin
	select 
		 date = dbo.format$(vd.value_date, 'dd/MMM hh:mm tt')
		,value 
	from attendance_vital_signs vs, attendance_vital_dates vd 
	where vs.date_id = vd.date_id
	and vd.attendance_id = @attendance_id
	and vs.vital_id = @vital_id
	order by vd.value_date			
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_vital_signs_view_pivot =====
create proc sp_attendance_vital_signs_view_pivot
(@attendance_id bigint, @vital_id tinyint)
as
begin
	declare 
		 @PivotColumns  nvarchar(MAX)
		,@querry		 nvarchar(MAX)


	select @PivotColumns = STUFF((SELECT  ',' 
						  + quotename(dbo.format$(vd.value_date,'dd/MM/yy hh:mm tt'))
					from attendance_vital_signs vs
					,attendance_vital_dates vd
					where vs.date_id = vd.date_id
					and vd.attendance_id = @attendance_id
					and vs.vital_id = @vital_id
					order by vd.value_date
				FOR XML PATH(''), TYPE
				).value('.', 'NVARCHAR(MAX)') 
			,1,1,'')

	set @querry = '
	select * from 
	(select 
		 date = dbo.format$(vd.value_date,''dd/MM/yy hh:mm tt'')
		,value = vs.value 
	from attendance_vital_signs vs
	,attendance_vital_dates vd
	where vs.date_id = vd.date_id
	and vd.attendance_id = ' + convert(varchar(50),@attendance_id) + '
	and vs.vital_id = ' + convert(varchar(5),@vital_id) + '
	) t
	pivot
	(sum(value) for date in (' + @PivotColumns + ')) pv'

	exec(@querry)

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_attendance_vitals_patient_details_view =====
create proc sp_attendance_vitals_patient_details_view
(@attendance_id bigint)
as
begin
	select
		 attendance_id  = a.Attendance_ID
		,FolderNo		= p.Folder_No
		,Name			= p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name
		,Photo			= p.Photo
		,Age			= dbo.format#(datediff(year, p.Birth_Dt, a.Start_Dt),'#')  + ' yr(s)'
		,Gender			= g.Description
		,Mobile			= p.Mobile_No
		,Balance		= p.Balance
	from attendance a, patients p, Gender g
	where a.Patient_ID = p.Patient_ID
	and p.Gender_ID = g.Gender_ID
	and a.Attendance_ID = @attendance_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_AttendanceLabDemographyView =====
create proc sp_AttendanceLabDemographyView
(@AttendanceID bigint)
as
begin
	select 
		 AttendanceID	= a.Attendance_ID
		,FacilityName	= f.Name
		,FacilityAddress  = convert(nvarchar(500), (f.Address + ', ' + f.Street + ', ' + f.Province + ', ' + State))
		,FacilityPhones =  convert(nvarchar(200), f.Phone_1 + isnull(', ' + f.Phone_2,''))
		,FacilityEmail =  f.Email
		,PatientName	= p.full_name
		,Gender			= p.gender
		,Age			= dbo.get_age(p.birth_dt, a.start_dt)
		,FolderNo		= p.folder_no
		,MobileNo		= p.Mobile_No
		,ModeOfPay		= m.Desciption
		,CardNo			= c.card_no
		,Payer			= isnull((select name from accreditors where accreditor_id = a.accreditor_id),'Patient')
		,OPDIPD			= oi.code
		,Outcome		= o.description
		,EpisodeType	= t.description
		,EpisodeStatus	= s.description
		,DateVisited	= dbo.format_date(a.start_dt, 'dd-MMM-yy')
		,DateDischarged	= dbo.format_date(a.end_dt, 'dd-MMM-yy')
		,Duration		= dbo.format_qty(datediff(day,a.start_dt,a.end_dt)) + ' day(s)'
		,Photo			= p.photo
	from attendance a
		,vw_patient_2 p
		,facility_branches f
		,patient_cards c
		,opd_ipd oi
		,attendance_types t
		,attendance_status s
		,outcome o
		,Payment_Modes m
	where a.patient_id = p.patient_id
	and a.card_id = c.card_id
	and a.opd_ipd_id = oi.opd_ipd_id
	and a.attendance_type_id =  t.attendance_type_id
	and a.status_id = s.status_id
	and a.outcome_id = o.outcome_id
	and a.payment_mode_id = m.Payment_Mode_ID
	and f.Branch_ID		= 1
	and a.attendance_id = @AttendanceID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_AttendanceLabResultsPrintView =====

create proc sp_AttendanceLabResultsPrintView
(@AttendanceID bigint)
as
begin
	select
			 DisplayID
			,Date		= dbo.format$(t.date,'dd-MMM-yy')
			,Test		= t.description
			,Result		= t.result
			,Normal		= t.normal
			,Units		= t.units
			,Comments	= t.comments
			,ResultID
			,AtServiceID
			,TemplateID
			,ServiceID
			,SortOrder
			,CreatedBy = t.CreatedBy
			,CreatedOn = dbo.format$(t.CreatedOn,'dd-MMM-yy HH:mm tt')
	from dbo.FnAttendanceServiceResultPrint(@AttendanceID) t
	--order by service_id, SortOrder
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_AUDIT =====

-------EXEC GenerateAudittrail 'Categories'

CREATE PROCEDURE SP_AUDIT @TableName SYSNAME
AS
BEGIN
	DECLARE
		 @Owner varchar(128) = 'dbo'
		,@AuditNameExtention varchar(128) = '_shadow'
		,@DropAuditTable bit = 0

	-- Check if table exists
	IF not exists (SELECT * FROM dbo.sysobjects WHERE id = object_id(N'[' + @Owner + '].[' + @TableName + ']') and OBJECTPROPERTY(id, N'IsUserTable') = 1)
	BEGIN
		PRINT 'ERROR: Table does not exist'
		RETURN
	END

	-- Check @AuditNameExtention
	IF @AuditNameExtention is null
	BEGIN
		PRINT 'ERROR: @AuditNameExtention cannot be null'
		RETURN
	END

	-- Drop audit table if it exists and drop should be forced
	IF (exists (SELECT * FROM dbo.sysobjects WHERE id = object_id(N'[' + @Owner + '].[' + @TableName + @AuditNameExtention + ']') and OBJECTPROPERTY(id, N'IsUserTable') = 1) and @DropAuditTable = 1)
	BEGIN
		PRINT 'Dropping audit table [' + @Owner + '].[' + @TableName + @AuditNameExtention + ']'
		EXEC ('drop table ' + @TableName + @AuditNameExtention)
	END

	-- Declare cursor to loop over columns
	DECLARE TableColumns CURSOR Read_Only
	FOR SELECT b.name, c.name as TypeName, b.length, b.isnullable, b.collation, b.xprec, b.xscale
		FROM sysobjects a 
		inner join syscolumns b on a.id = b.id 
		inner join systypes c on b.xtype = c.xtype and c.name <> 'sysname' 
		WHERE a.id = object_id(N'[' + @Owner + '].[' + @TableName + ']') 
		and OBJECTPROPERTY(a.id, N'IsUserTable') = 1 
		ORDER BY b.colId

	OPEN TableColumns

	-- Declare temp variable to fetch records into
	DECLARE @ColumnName varchar(128)
	DECLARE @ColumnType varchar(128)
	DECLARE @ColumnLength smallint
	DECLARE @ColumnNullable int
	DECLARE @ColumnCollation sysname
	DECLARE @ColumnPrecision tinyint
	DECLARE @ColumnScale tinyint

	-- Declare variable to build statements
	DECLARE @CreateStatement varchar(8000)
	DECLARE @ListOfFields varchar(2000)
	SET @ListOfFields = ''


	-- Check if audit table exists
	IF exists (SELECT * FROM dbo.sysobjects WHERE id = object_id(N'[' + @Owner + '].[' + @TableName + @AuditNameExtention + ']') and OBJECTPROPERTY(id, N'IsUserTable') = 1)
	BEGIN
		-- AuditTable exists, update needed
		PRINT 'Table already exists. Only triggers will be updated.'

		FETCH Next FROM TableColumns
		INTO @ColumnName, @ColumnType, @ColumnLength, @ColumnNullable, @ColumnCollation, @ColumnPrecision, @ColumnScale
		
		WHILE @@FETCH_STATUS = 0
		BEGIN
			IF (@ColumnType <> 'text' and @ColumnType <> 'ntext' and @ColumnType <> 'image' and @ColumnType <> 'timestamp')
			BEGIN
				SET @ListOfFields = @ListOfFields + @ColumnName + ','
			END

			FETCH Next FROM TableColumns
			INTO @ColumnName, @ColumnType, @ColumnLength, @ColumnNullable, @ColumnCollation, @ColumnPrecision, @ColumnScale

		END
	END
	ELSE
	BEGIN
		-- AuditTable does not exist, create new

		-- Start of create table
		SET @CreateStatement = 'CREATE TABLE [' + @Owner + '].[' + @TableName + @AuditNameExtention + '] ('
		SET @CreateStatement = @CreateStatement + '[AuditId] [bigint] IDENTITY (1, 1) NOT NULL,'

		FETCH Next FROM TableColumns
		INTO @ColumnName, @ColumnType, @ColumnLength, @ColumnNullable, @ColumnCollation, @ColumnPrecision, @ColumnScale
		
		WHILE @@FETCH_STATUS = 0
		BEGIN
			IF (@ColumnType <> 'text' and @ColumnType <> 'ntext' and @ColumnType <> 'image' and @ColumnType <> 'timestamp')
			BEGIN
				SET @ListOfFields = @ListOfFields + @ColumnName + ','
		
				SET @CreateStatement = @CreateStatement + '[' + @ColumnName + '] [' + @ColumnType + '] '
				
				IF @ColumnType in ('binary', 'char', 'nchar', 'nvarchar', 'varbinary', 'varchar')
				BEGIN
					IF (@ColumnLength = -1)
						Set @CreateStatement = @CreateStatement + '(max) '	 	
					ELSE
						SET @CreateStatement = @CreateStatement + '(' + cast(@ColumnLength as varchar(10)) + ') '	 	
				END
		
				IF @ColumnType in ('decimal', 'numeric')
					SET @CreateStatement = @CreateStatement + '(' + cast(@ColumnPrecision as varchar(10)) + ',' + cast(@ColumnScale as varchar(10)) + ') '	 	
		
				IF @ColumnType in ('char', 'nchar', 'nvarchar', 'varchar', 'text', 'ntext')
					SET @CreateStatement = @CreateStatement + 'COLLATE ' + @ColumnCollation + ' '
		
				IF @ColumnNullable = 0
					SET @CreateStatement = @CreateStatement + 'NOT '	 	
		
				SET @CreateStatement = @CreateStatement + 'NULL, '	 	
			END

			FETCH Next FROM TableColumns
			INTO @ColumnName, @ColumnType, @ColumnLength, @ColumnNullable, @ColumnCollation, @ColumnPrecision, @ColumnScale
		END
		
		-- Add audit trail columns
		SET @CreateStatement = @CreateStatement + '[AuditAction] [char] (1) COLLATE SQL_Latin1_General_CP1_CI_AS NOT NULL ,'
		SET @CreateStatement = @CreateStatement + '[AuditDate] [datetime] NOT NULL ,'
		SET @CreateStatement = @CreateStatement + '[AuditUser] [varchar] (50) COLLATE SQL_Latin1_General_CP1_CI_AS NOT NULL,'
		SET @CreateStatement = @CreateStatement + '[AuditApp] [varchar](128) COLLATE SQL_Latin1_General_CP1_CI_AS NULL)' 

		-- Create audit table
		PRINT 'Creating audit table [' + @Owner + '].[' + @TableName + @AuditNameExtention + ']'
		EXEC (@CreateStatement)

		-- Set primary key and default values
		SET @CreateStatement = 'ALTER TABLE [' + @Owner + '].[' + @TableName + @AuditNameExtention + '] ADD '
		SET @CreateStatement = @CreateStatement + 'CONSTRAINT [DF_' + @TableName + @AuditNameExtention + '_AuditDate] DEFAULT (getdate()) FOR [AuditDate],'
		SET @CreateStatement = @CreateStatement + 'CONSTRAINT [DF_' + @TableName + @AuditNameExtention + '_AuditUser] DEFAULT (suser_sname()) FOR [AuditUser],CONSTRAINT [PK_' + @TableName + @AuditNameExtention + '] PRIMARY KEY  CLUSTERED '
		SET @CreateStatement = @CreateStatement + '([AuditId])  ON [PRIMARY], '
		SET @CreateStatement = @CreateStatement + 'CONSTRAINT [DF_' + @TableName + @AuditNameExtention + '_AuditApp]  DEFAULT (''App=('' + rtrim(isnull(app_name(),'''')) + '') '') for [AuditApp]'

		EXEC (@CreateStatement)

	END

	CLOSE TableColumns
	DEALLOCATE TableColumns

	/* Drop Triggers, if they exist */
	PRINT 'Dropping triggers'
	IF exists (SELECT * FROM dbo.sysobjects WHERE id = object_id(N'[' + @Owner + '].[tr_' + @TableName + '_Insert]') and OBJECTPROPERTY(id, N'IsTrigger') = 1) 
		EXEC ('drop trigger [' + @Owner + '].[tr_' + @TableName + '_Insert]')

	IF exists (SELECT * FROM dbo.sysobjects WHERE id = object_id(N'[' + @Owner + '].[tr_' + @TableName + '_Update]') and OBJECTPROPERTY(id, N'IsTrigger') = 1) 
		EXEC ('drop trigger [' + @Owner + '].[tr_' + @TableName + '_Update]')

	IF exists (SELECT * FROM dbo.sysobjects WHERE id = object_id(N'[' + @Owner + '].[tr_' + @TableName + '_Delete]') and OBJECTPROPERTY(id, N'IsTrigger') = 1) 
		EXEC ('drop trigger [' + @Owner + '].[tr_' + @TableName + '_Delete]')

	/* Create triggers */
	PRINT 'Creating triggers' 
	EXEC ('CREATE TRIGGER tr_' + @TableName + '_Insert ON ' + @Owner + '.' + @TableName + ' FOR INSERT AS INSERT INTO ' + @TableName + @AuditNameExtention + '(' +  @ListOfFields + 'AuditAction) SELECT ' + @ListOfFields + '''I'' FROM Inserted')

	EXEC ('CREATE TRIGGER tr_' + @TableName + '_Update ON ' + @Owner + '.' + @TableName + ' FOR UPDATE AS INSERT INTO ' + @TableName + @AuditNameExtention + '(' +  @ListOfFields + 'AuditAction) SELECT ' + @ListOfFields + '''U'' FROM Inserted')

	EXEC ('CREATE TRIGGER tr_' + @TableName + '_Delete ON ' + @Owner + '.' + @TableName + ' FOR DELETE AS INSERT INTO ' + @TableName + @AuditNameExtention + '(' +  @ListOfFields + 'AuditAction) SELECT ' + @ListOfFields + '''D'' FROM Deleted')

END







GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_auto_update_nhis_detension =====

CREATE proc [dbo].[sp_auto_update_nhis_detension]
(@error_number int = 0 out, @error_message sysname = '' out)
as
begin
	declare @flag int = 0
	declare @tbl table (attendance_id bigint, service_id int, frq int, unit_amt decimal(20,6), payer char(1), service_dt date)

	select @error_number = 0, @error_message = 'Successful'

	begin try

		update attendance set 
			Status_ID  = 1
		where attendance_id in
		(select a.attendance_id
		from attendance a, Outcome o
		where a.Outcome_ID = o.Outcome_ID
		and o.io = 'O'
		and a.OPD_IPD_ID = 2 
		and a.Status_ID = 2)

		insert into @tbl(Attendance_ID,Service_ID,FrQ,Unit_Amt,payer,Service_Dt)
		select
			Attendance_ID
			,service_id = (case when datediff(year,p.Birth_Dt, a.Start_Dt) < 12 then 897 else 896 end)
			,frq		= 1
			,unit_amt	= dbo.Branch_Service_Cost(1,(case when datediff(year,p.Birth_Dt, a.Start_Dt) < 12 then 897 else 896 end),5,a.start_dt)
			,payer		= 'A'
			,service_Dt = a.Start_Dt
		from Attendance a, Patients p
		where a.Patient_ID = p.Patient_ID
		and a.Status_ID = 1
		and a.OPD_IPD_ID = 2
		and a.Billing_Module_ID = 2
		--and a.Outcome_ID = 3
		and a.Attendance_ID not in (select attendance_id from outcome_log where outcome_id = 2)
		and a.Attendance_ID in (select attendance_id from outcome_log where outcome_id = 3)
		--and a.Attendance_ID in (select attendance_id from Attendance_Service where service_id in(896,897))
		and a.attendance_id  not in (select attendance_id from NHISClaims..Attendance)
		and a.attendance_id  not in (select attendance_id from NHISClaims..DeletedAttendance)
	end try
	begin catch
		select @error_number =  error_number(), @error_message = error_message()
		return @error_number
	end catch

	select @flag = count(1) from @tbl

	if (@flag = 0)
	begin
		select @error_number =  0, @error_message = 'Successful'
		return @error_number 
	end

	begin try
		update Attendance_Status set Allow_Update = 1 where Status_ID = 1
		update attendance set Status_ID = 2	where attendance_id in (select attendance_id from @tbl)
		update Attendance_Status set Allow_Update = 0 where Status_ID = 1
	end try
	begin catch
		select @error_number =  error_number(), @error_message = error_message()
		update Attendance_Status set Allow_Update = 0 where Status_ID = 1
		return @error_number
	end catch

	begin try
		--insert into Attendance_Service(Attendance_ID,Service_ID,FrQ,Unit_Amt,payer,Service_Dt)
		--select
		--	Attendance_ID,Service_ID,FrQ,Unit_Amt,payer,Service_Dt
		--from @tbl

		update attendance set Status_ID = 1	
		where attendance_id in (select attendance_id from @tbl)
		and Status_ID = 2
	end try
	begin catch
		select @error_number =  error_number(), @error_message = error_message()

		update attendance set Status_ID = 1	
		where attendance_id in (select attendance_id from @tbl)
		and Status_ID = 2

		return @error_number
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_AutoChart =====

create proc sp_AutoChart
(
	 @AttendanceID	 bigint
	,@BeginDate		 date
	,@EndDate		 date
	,@Success		 bit		= 0  out
	,@Message		sysname		= '' out
)
as
begin
	declare @RequestID numeric(30), @Count int
	declare @Requests table(RequestID numeric(30) primary key)

	select @Success = 1, @Message = 'Success'

	delete from attendance_drug_admin where attendance_id = @AttendanceID

	insert @Requests(RequestID)
	select
		request_id
	from attendance_product_requests
	where attendance_id = @AttendanceID
	and Frequency != -1

	select @Count = count(1) from @Requests

	while @Count != 0
	begin
		select top 1 @RequestID = RequestID from @Requests

		exec sp_Sch_Request @RequestID
		
		delete from @Requests where RequestID = @RequestID

	   select @Count = count(1) from @Requests
	end

	begin try
		insert attendance_drug_admin(attendance_id,admin_dt,product_package_id,qty,dose,create_by,create_dt,branch_id,ScheduleID)
		select
			 attendance_id		=  r.attendance_id
			,admin_dt			=  s.AdminDate
			,product_package_id	= r.product_package_id
			,qty				= 1
			,dose				= r.dose
			,created_by			= isnull(s.AdminUser,'')
			,Create_dt			= getdate()
			,branch_id			= 1
			,ScheduleID			= s.EnumValue
			from attendance_product_requests r, DosageScheduleTable s
		where r.request_id =  s.RequestID
		and s.EnumValue not in (select isnull(ScheduleID,0) from attendance_drug_admin)
		and convert(date,s.AdminDate) between @BeginDate and @EndDate
		and r.attendance_id = @AttendanceID
	end try
	begin catch
		select 
			 @Success = 0
			,@Message = error_message()
			return -1
	end catch

	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_BACKUP =====


CREATE PROC SP_BACKUP
	(
	 @DB_NAME SYSNAME		------ DATABASE NAME
	,@ACTION NVARCHAR(10)		------ C / R
	,@BACKUP_FILE_LOCATION NVARCHAR(1000) ------ FILE LOCATION
	)
AS

BEGIN


DECLARE

	@LOGICAL_DATA_NAME NVARCHAR(128), 
	@LOGICAL_LOG_NAME NVARCHAR(128),
	@NEW_DATA_LOCATION NVARCHAR(1000), 
	@NEW_LOG_LOCATION NVARCHAR(1000)


	IF (@ACTION = 'C')
	BEGIN
	BACKUP DATABASE @DB_NAME TO  
		DISK = @BACKUP_FILE_LOCATION
		WITH NOFORMAT, NOINIT,  NAME = @DB_NAME, 
		SKIP, NOREWIND, NOUNLOAD,  STATS = 10

	RETURN 1

	END

	IF (@ACTION != 'R')
	BEGIN
	RAISERROR ('INVALID COMMAND, USE C - TO CREATE, R -  TO RESTORE', 16,1)
	RETURN 0
	END


	SELECT 				-------------EXISTING DATAFILEPATH
		@NEW_DATA_LOCATION = RTRIM(F.FILENAME)
		FROM MASTER..SYSDATABASES D, MASTER..SYSALTFILES F
		WHERE D.DBID = F.DBID
		AND D.NAME = @DB_NAME
		AND F.GROUPID = 1


	SELECT 				-----------EXISTING LOG FILE PATH
	@NEW_LOG_LOCATION = RTRIM(F.FILENAME)
	FROM MASTER..SYSDATABASES D, MASTER..SYSALTFILES F
	WHERE D.DBID = F.DBID
	AND D.NAME = @DB_NAME
	AND F.GROUPID  = 0






	-- STORES RESTORE FILELISTONLY RESULT SET
	CREATE TABLE #RESTOREFILELISTONLY
	(
	 LOGICALNAME NVARCHAR(128),
	 PHYSICALNAME NVARCHAR(260),
	 TYPE CHAR(1),
	 FILEGROUPNAME NVARCHAR(128),
	 [SIZE] NUMERIC(20,0),
	 [MAXSIZE] NUMERIC(20,0),
	 Fileid int,
	 CreateLSN bit,
	 DropLSN bit,
	 UniqueId nvarchar(3000),
	 ReadOnlyLSN varchar(3000),	
	 ReadWriteLSN varchar(3000),	
	 BackupSizeInBytes varchar(3000),	
	 SourceBlockSize varchar(3000),	
	 FileGroupId varchar(3000),	
	 LogGroupGUID varchar(3000),	
	 DifferentialBaseLSN varchar(3000),	
	 DifferentialBaseGUID varchar(3000),	
	 IsReadOnly varchar(3000),	
	 IsPresent varchar(3000),	
	 TDEThumbprint varchar(3000)
	)

	INSERT INTO #RESTOREFILELISTONLY
	EXEC('RESTORE FILELISTONLY FROM DISK = ''' + @BACKUP_FILE_LOCATION + '''')


	SELECT @LOGICAL_DATA_NAME = LOGICALNAME
	FROM #RESTOREFILELISTONLY
	WHERE TYPE = 'D'

	SELECT @LOGICAL_LOG_NAME = LOGICALNAME
	FROM #RESTOREFILELISTONLY
	WHERE TYPE = 'L'

	DROP TABLE #RESTOREFILELISTONLY


	RESTORE DATABASE @DB_NAME FROM DISK = @BACKUP_FILE_LOCATION WITH FILE = 1,
	MOVE @LOGICAL_DATA_NAME TO @NEW_DATA_LOCATION,
	MOVE @LOGICAL_LOG_NAME TO @NEW_LOG_LOCATION,
	NOUNLOAD,  REPLACE,  STATS = 10

/*
RESTORE DATABASE @DB_NAME
FROM DISK = @BACKUP_FILE_LOCATION
WITH REPLACE,
MOVE @LOGICAL_DATA_NAME TO @NEW_DATA_LOCATION,
MOVE @LOGICAL_LOG_NAME TO @NEW_LOG_LOCATION
*/


/*
SELECT 
	@DB_NAME,
	@BACKUP_FILE_LOCATION,
	@LOGICAL_DATA_NAME,
	@LOGICAL_LOG_NAME,
	@NEW_DATA_LOCATION,
	@NEW_LOG_LOCATION
*/

END










GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bed_types_view =====
create proc sp_bed_types_view
as
begin
	select 
		 bed_type_id
		,description 
	from bed_types
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_beds_add =====

create proc sp_beds_add
(@room_id int, @bed_no varchar(20), @bed_type_id smallint ,@remarks varchar(300) = ''
, @error_number int = 0  out, @error_message sysname= '' out)
as
begin
	declare @branch_id int = dbo.my_branch_id()

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		insert into beds(room_id,bed_no,bed_type_id,remarks) values (@room_id, @bed_no, @bed_type_id, @remarks)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_beds_delete =====

create proc sp_beds_delete
(@bed_id int, @error_number int = 0  out, @error_message sysname= '' out)
as
begin
	declare @branch_id int = dbo.my_branch_id()

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		delete from beds where bed_id = @bed_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_beds_update =====

create proc sp_beds_update
(@bed_id int,@room_id int, @bed_no varchar(20), @bed_type_id smallint ,@remarks varchar(300) = ''
, @error_number int = 0  out, @error_message sysname= '' out)
as
begin
	declare @branch_id int = dbo.my_branch_id()

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update beds set 
			 room_id = @room_id
			,bed_no = @bed_no
			,bed_type_id = @bed_type_id
			,remarks = @remarks
		where bed_id = @bed_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_beds_view =====
CREATE proc sp_beds_view
(@room_id int, @search varchar(50) = '')
as
begin
	select
		 bed_id = b.bed_id
		,RoomNo = r.room_no
		,BedNo = b.bed_no
		,BedType = bt.description
		,Status = bs.description
		,btnDelete = convert(varchar(50),'Delete')
	from beds b, bed_types bt, bed_status bs,rooms r
	where b.room_id = r.room_id
	and b.status_id = bs.status_id
	and b.bed_type_id = bt.bed_type_id
	and r.room_id = @room_id
	and b.bed_no like '%' + @search + '%'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_beds_view_by_room =====

create proc sp_beds_view_by_room
(@room_id int)
as
begin
	select 
		 bed_id = b.bed_id
		,RoomNo  = r.room_no
		,BedNo	 = b.bed_no
		,BedType = bt.description
		,Remarks = b.remarks
		,Status	 = bs.description
		,btnaction	= bs.nxt_action
		,checkstate = bs.check_status
		,room_id	= r.room_id
	from beds b, bed_types bt, bed_status bs, rooms r
	where b.bed_type_id = bt.bed_type_id
	and b.status_id = bs.status_id
	and b.room_id = r.room_id
	and b.room_id = @room_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_add_drugs_prescribed_ungiven =====

CREATE proc sp_bill_add_drugs_prescribed_ungiven
	(@attendance_id bigint
	,@error_number	int		= 0  out
	,@error_message sysname = '' out)
as
begin
	declare 
		 @tran_log_id		bigint
		,@invoice_item_id	bigint
		,@issue_dt			date
		,@physician_id		int
		,@dosage			varchar(300)
		,@flag				int = 0
		,@id				int
		,@RequestDateTime	datetime
		,@Guid				uniqueidentifier

	declare  @tbl table
	(id						int primary key
	,tran_log_id			bigint
	,invoice_item_id		bigint
	,issue_dt				date
	,physician_id			int
	,dosage					varchar(300)
	,RequestDateTime		datetime
	,Guid					uniqueidentifier)

	select @error_number = 0, @error_message = 'Successful !!'

	insert @tbl(id, tran_log_id,invoice_item_id,issue_dt,physician_id,dosage, RequestDateTime,Guid)
	select
		id, tran_log_id,invoice_item_id,issue_dt,physician_id,dosage,RequestDateTime, Guid
	from dbo.fn_bill_drugs_prescribed_ungiven(@attendance_id)

	select @flag = count(1) from @tbl

	if (@flag = 0)
	begin
		select @error_number = -1, @error_message = 'No Prescribed Drug Available !!'

		return @error_number
	end

	while @flag > 0
	begin
		select top 1
			 @id				= id
			,@tran_log_id		= tran_log_id
			,@invoice_item_id	= invoice_item_id
			,@issue_dt			= issue_dt
			,@physician_id		= physician_id
			,@dosage			= dosage
			,@RequestDateTime	= RequestDateTime
			,@Guid				= Guid
		from @tbl

		exec sp_bill_attendance_drug_add2
				 @attendance_id		= @attendance_id
				,@issue_dt			= @issue_dt
				,@physician_id		= @physician_id
				,@dosage			= @dosage
				,@invoice_item_id	= @invoice_item_id
				,@RequestDateTime	= @RequestDateTime
				,@Guid				= @Guid
				,@error_number		= @error_number		out
				,@error_message		= @error_message	out

		delete from @tbl where id = @id

		select @flag = count(1) from @tbl

	end

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_add_drugs_prescribed_ungiven_by_req =====

CREATE proc sp_bill_add_drugs_prescribed_ungiven_by_req
	(@request_id	numeric(30)
	,@error_number	int		= 0  out
	,@error_message sysname = '' out)
as
begin
	declare 
		 @tran_log_id		bigint
		,@attendance_id		bigint
		,@invoice_item_id	bigint
		,@issue_dt			date
		,@physician_id		int
		,@dosage			varchar(300)
		,@flag				int = 0
		,@id				int
		,@RequestDateTime	datetime
		,@Guid				uniqueidentifier

	declare  @tbl table
	(id						int primary key
	,tran_log_id			bigint
	,invoice_item_id		bigint
	,issue_dt				date
	,physician_id			int
	,dosage					varchar(300)
	,RequestDateTime		datetime
	,Guid					uniqueidentifier)

	select @error_number = 0, @error_message = 'Successful !!'

	select 
		@attendance_id = attendance_id 
	from attendance_product_requests
	where request_id = @request_id

	insert @tbl(id, tran_log_id,invoice_item_id,issue_dt,physician_id,dosage, RequestDateTime,Guid)
	select
		id, tran_log_id,invoice_item_id,issue_dt,physician_id,dosage,RequestDateTime,Guid
	from dbo.fn_bill_drugs_prescribed_ungiven(@attendance_id)
	where request_id = @request_id

	select @flag = count(1) from @tbl

	if (@flag = 0)
	begin
		select @error_number = -1, @error_message = 'No Prescribed Drug Available !!'

		return @error_number
	end

	while @flag > 0
	begin
		select top 1
			 @id = id
			,@tran_log_id = tran_log_id
			,@invoice_item_id = invoice_item_id
			,@issue_dt = issue_dt
			,@physician_id = physician_id
			,@dosage = dosage
			,@RequestDateTime = RequestDateTime
			,@Guid	= Guid
		from @tbl

		--exec sp_bill_attendance_drug_add
		--		 @attendance_id		= @attendance_id
		--		,@issue_dt			= @issue_dt
		--		,@physician_id		= @physician_id
		--		,@dosage			= @dosage
		--		,@invoice_item_id	= @invoice_item_id
		--		,@error_number		= @error_number		out
		--		,@error_message		= @error_message	out


		exec sp_bill_attendance_drug_add2
				 @attendance_id		= @attendance_id
				,@issue_dt			= @issue_dt
				,@physician_id		= @physician_id
				,@dosage			= @dosage
				,@invoice_item_id	= @invoice_item_id
				,@RequestDateTime	= @RequestDateTime
				,@Guid				= @Guid
				,@error_number		= @error_number		out
				,@error_message		= @error_message	out

		delete from @tbl where id = @id

		select @flag = count(1) from @tbl

	end

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_attendances =====
CREATE proc sp_bill_attendance_attendances
(@attendance_id bigint)
as
begin
	select
		attendance_id = a.attendance_id
		,Description = convert(varchar(400), convert(varchar(50),a.attendance_id) 
						+ ' - ' +  (case when s.status_id = 1 then '' else  s.description end)
						+ ' ' + dbo.format$(a.start_dt,'dd/MMM/yy') 
						+ ' ' +  o.code + ' ' +  bm.name + ' ' 
						+ ' - ' + dbo.format$(a.end_dt,'dd/MMM/yy') + ')')
	from attendance a, billing_modules bm, attendance_status s, opd_ipd o
	where a.billing_module_id = bm.billing_module_id
	and a.status_id = s.status_id
	and a.opd_ipd_id = o.opd_ipd_id
	and a.patient_id in
	(select patient_id
	 from attendance 
	 where attendance_id = @attendance_id)
	 order by a.attendance_id desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_breakdown_add_payment =====

CREATE proc sp_bill_attendance_breakdown_add_payment
(
	 @attendance_id	bigint
	,@charge_code	smallint
	,@detail_id		int
	,@amt			decimal(20,2)
	,@description	varchar(300)
	,@receipt_id	bigint			= 0		output
	,@error_number	int				= 0		output
	,@error_message	sysname			= null	output
)
as
begin

	declare
		 @payment_dt			date		= getdate()
		,@payment_tm			time		= getdate()
		,@journal_id			int
		,@patient_id			bigint	
		,@add_description		bit				= 0
		,@cheque_no				varchar(20)		= null
		,@entity_category_id	tinyint			= null
		,@entity_group_id		int				= null
		,@entity_id				bigint			= null
		,@list_id				bigint			= null
		,@flag					int				= 0
		,@detail_charge_code	int				= 0
		,@FinancialCategoryID	smallint
		,@ItemGuid				uniqueidentifier

	select 
		 @error_number  = 0
		,@error_message = null
		,@patient_id	= patient_id
		,@receipt_id	= 0
	from attendance	where attendance_id = @attendance_id

	select
		 @entity_category_id = isnull(entity_category_id,0)
		,@entity_group_id	 = isnull(entity_group_id,0)
		,@entity_id			 = isnull([entity_id],0)
		,@list_id			 = isnull(list_id,0)
		,@detail_charge_code = charge_code
		,@FinancialCategoryID	= FinancialCategoryID
		,@ItemGuid				= ItemGuid
	from dbo.fn_attendance_payment_breakdown(@attendance_id, @charge_code)
	where id = @detail_id
	

	select 
		@journal_id = pmt_journal_id
	from charge_codes where charge_code = @detail_charge_code

	begin try
		insert  patient_pmt_history
				   ([payment_dt]
				   ,[payment_tm]
				   ,[patient_id]
				   ,[journal_id]
				   ,[amt]
				   ,[add_description]
				   ,[description]
				   ,[attendance_id]
				   ,[cheque_no]
				   ,charge_code
				   ,entity_category_id
				   ,entity_group_id
				   ,[entity_id]
				   ,list_id
				   ,FinancialCategoryID
				   ,ItemGuid)
				   
			 values
					(@payment_dt
					,@payment_tm
					,@patient_id
					,@journal_id
					,@amt
					,@add_description
					,@description
					,@attendance_id
					,@cheque_no
					,@detail_charge_code
					,@entity_category_id
					,@entity_group_id
					,@entity_id
					,@list_id
					,@FinancialCategoryID
					,@ItemGuid)					
			set @receipt_id	= scope_identity()
	end try

	begin catch
			select 
				 @receipt_id	= 0
				,@error_number	= error_number()
				,@error_message	= error_message()

			return @error_number

	end catch

	begin try
		if (@list_id != 0)
		begin
			insert patient_pmt_history_details(receipt_id,trans_dt,description,amt,FinancialCategoryID,ItemGuid)
			select
				 receipt_id		= @receipt_id
				,trans_dt		= isnull(p.date, getdate())
				,description	= p.description
				,amt			= p.debit
				,FinancialCategoryID = p.FinancialCategoryID
				,ItemGuid			= p.ItemGuid
			from dbo.fn_attendance_payment_breakdown(@attendance_id, @charge_code) p
			where p.list_id = @list_id
		end

		if (@list_id = 0)
		begin

			select 
				@flag = count(1)
			from dbo.fn_attendance_payment_breakdown(@attendance_id, @charge_code)
			where list_id is not null

			if (@flag = 0)
			begin
				insert patient_pmt_history_details(receipt_id,trans_dt,description,amt,FinancialCategoryID,ItemGuid)
				select
					 receipt_id		= @receipt_id
					,trans_dt		= isnull(date, getdate())
					,description	= description
					,amt			= debit
					,FinancialCategoryID = p.FinancialCategoryID
					,ItemGuid		= p.ItemGuid
				from dbo.fn_attendance_payment_breakdown(@attendance_id, @charge_code) p
			end

			if (@flag != 0)
			begin
				insert patient_pmt_history_details(receipt_id,trans_dt,description,amt,FinancialCategoryID,ItemGuid)
				select
					 receipt_id		= @receipt_id
					,trans_dt		= isnull(date, getdate())
					,description	= description
					,amt			= debit
					,FinancialCategoryID = p.FinancialCategoryID
					,ItemGuid		= p.ItemGuid
				from dbo.fn_attendance_payment_breakdown(@attendance_id, @charge_code) p
				where list_id ! = 0
			end
		end

	end try
	begin catch
			select 
				 @error_number	= error_number()
				,@error_message	= error_message()

			return @error_number
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_breakdown_add_reversal =====
CREATE proc sp_bill_attendance_breakdown_add_reversal
(
	 @attendance_id	bigint
	,@charge_code	smallint
	,@detail_id		int
	,@amt			decimal(20,2)
	,@description	varchar(300)
	,@receipt_id	bigint			= 0		output
	,@error_number	int				= 0		output
	,@error_message	sysname			= null	output
)
as
begin

	declare
		 @payment_dt			date		= getdate()
		,@payment_tm			time		= getdate()
		,@journal_id			int
		,@patient_id			bigint	
		,@add_description		bit				= 0
		,@cheque_no				varchar(20)		= null
		,@entity_category_id	tinyint			= null
		,@entity_group_id		int				= null
		,@entity_id				bigint			= null
		,@list_id				bigint			= null
		,@flag					int				= 0
		,@detail_charge_code	int				= 0

	select 
		 @error_number  = 0
		,@error_message = null
		,@patient_id	= patient_id
		,@receipt_id	= 0
	from attendance	where attendance_id = @attendance_id

	select
		 @entity_category_id = isnull(entity_category_id,0)
		,@entity_group_id	 = isnull(entity_group_id,0)
		,@entity_id			 = isnull([entity_id],0)
		,@list_id			 = isnull(list_id,0)
		,@detail_charge_code = charge_code
	from dbo.fn_attendance_payment_breakdown(@attendance_id, @charge_code)
	where id = @detail_id
	
	select 
		@journal_id = rev_journal_id 
	from charge_codes where charge_code = @detail_charge_code

	begin try
		insert into patient_pmt_history
				   ([payment_dt]
				   ,[payment_tm]
				   ,[patient_id]
				   ,[journal_id]
				   ,[amt]
				   ,[add_description]
				   ,[description]
				   ,[attendance_id]
				   ,[cheque_no]
				   ,charge_code
				   ,entity_category_id
				   ,entity_group_id
				   ,[entity_id]
				   ,list_id)
			 values
					(@payment_dt
					,@payment_tm
					,@patient_id
					,@journal_id
					,@amt
					,@add_description
					,@description
					,@attendance_id
					,@cheque_no
					,@detail_charge_code
					,@entity_category_id
					,@entity_group_id
					,@entity_id
					,@list_id)
					
			set @receipt_id	= scope_identity()
	end try

	begin catch
			select 
				 @error_number	= error_number()
				,@error_message	= error_message()

			return @error_number

	end catch

	begin try
		insert into patient_pmt_history_details(receipt_id,trans_dt,description,amt)
		select
			 receipt_id		= @receipt_id
			,trans_dt		= getdate()
			,description	= @description
			,amt			= @amt * -1		
	end try
	begin catch
			select 
				 @error_number	= error_number()
				,@error_message	= error_message()

			return @error_number
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_digitized_diagnosis_view =====
CREATE proc sp_bill_attendance_digitized_diagnosis_view
(@attendance_id bigint)
as
begin
	declare @totalpages int = 0
	
	select 
		@totalpages = count(1)
	from attendance_digitized_images i
	where attendance_id = @attendance_id
	and i.domain_id	= 1

	select 
		 image_id = i.image_id
		,photo = i.photo
		,created_by = convert(varchar(300), i.created_by + '  ' + dbo.format$(i.created_on, 'dd/MMM/yyyy hh:mm tt'))
		,physician = (select 
							convert(varchar(300), name +  ' (' + s.description + ')')
						from physicians p, specialties s 
						where p.specialty_id = s.specialty_id
						and  p.physician_id = i.physician_id)
		,PageNo  =  'Page#' + dbo.format#(row_number() over( order by i.image_id asc),'#') 
					+ ' of ' + dbo.format#(@totalpages,'#') + ' Pages'
		,allow_edit = i.allow_edit
	from attendance_digitized_images i
	where attendance_id = @attendance_id
	and i.domain_id	= 1
	order by i.image_id desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_digitized_drugs_view =====
create proc sp_bill_attendance_digitized_drugs_view
(@attendance_id bigint)
as
begin
	declare @totalpages int = 0
	
	select 
		@totalpages = count(1)
	from attendance_digitized_images i
	where attendance_id = @attendance_id
	and i.domain_id	= 4

	select 
		 image_id = i.image_id
		,photo = i.photo
		,created_by = convert(varchar(300), i.created_by + '  ' + dbo.format$(i.created_on, 'dd/MMM/yyyy hh:mm tt'))
		,physician = (select 
							convert(varchar(300), name +  ' (' + s.description + ')')
						from physicians p, specialties s 
						where p.specialty_id = s.specialty_id
						and  p.physician_id = i.physician_id)
		,PageNo  =  'Page#' + dbo.format#(row_number() over( order by i.image_id asc),'#') 
					+ ' of ' + dbo.format#(@totalpages,'#') + ' Pages'
		,allow_edit = i.allow_edit
	from attendance_digitized_images i
	where attendance_id = @attendance_id
	and i.domain_id	= 4
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_digitized_image_add =====
CREATE proc sp_bill_attendance_digitized_image_add
(
	 @attendance_id bigint
	,@domain_id		tinyint
	,@physician_id	int			=  null
	,@template_id	int
	,@error_number	int			= 0		out
	,@error_message	sysname		= null	out
)
as
begin
	declare @flag int = 0

	select @error_message = 'Successfull', @error_number = 0

	begin try
		insert into attendance_digitized_images(attendance_id,domain_id,physician_id, photo)
		select
			 attendance_id  = @attendance_id
			,domain_id		= t.domain_id
			,physician_id	= @physician_id
			,photo			= t.photo
		from digitized_domain_templates t
		where template_id = @template_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch
	
	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_digitized_image_update =====

create proc sp_bill_attendance_digitized_image_update
(
	 @image_id		numeric(30)
	,@photo			image
	,@error_number	int		= 0		output
	,@error_message sysname = null	output
)
as
begin
	select @error_number = 0, @error_message = ''
	begin try
		update attendance_digitized_images set
			Photo = @photo
		where image_id = @image_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch
	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_digitized_investigations_view =====
create proc sp_bill_attendance_digitized_investigations_view
(@attendance_id bigint)
as
begin
	declare @totalpages int = 0
	
	select 
		@totalpages = count(1)
	from attendance_digitized_images i
	where attendance_id = @attendance_id
	and i.domain_id	= 2

	select 
		 image_id = i.image_id
		,photo = i.photo
		,created_by = convert(varchar(300), i.created_by + '  ' + dbo.format$(i.created_on, 'dd/MMM/yyyy hh:mm tt'))
		,physician = (select 
							convert(varchar(300), name +  ' (' + s.description + ')')
						from physicians p, specialties s 
						where p.specialty_id = s.specialty_id
						and  p.physician_id = i.physician_id)
		,PageNo  =  'Page#' + dbo.format#(row_number() over( order by i.image_id asc),'#') 
					+ ' of ' + dbo.format#(@totalpages,'#') + ' Pages'
		,allow_edit = i.allow_edit
	from attendance_digitized_images i
	where attendance_id = @attendance_id
	and i.domain_id	= 2
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_digitized_treatments_view =====

create proc sp_bill_attendance_digitized_treatments_view
(@attendance_id bigint)
as
begin
	declare @totalpages int = 0
	
	select 
		@totalpages = count(1)
	from attendance_digitized_images i
	where attendance_id = @attendance_id
	and i.domain_id	= 3

	select 
		 image_id = i.image_id
		,photo = i.photo
		,created_by = convert(varchar(300), i.created_by + '  ' + dbo.format$(i.created_on, 'dd/MMM/yyyy hh:mm tt'))
		,physician = (select 
							convert(varchar(300), name +  ' (' + s.description + ')')
						from physicians p, specialties s 
						where p.specialty_id = s.specialty_id
						and  p.physician_id = i.physician_id)
		,PageNo  =  'Page#' + dbo.format#(row_number() over( order by i.image_id asc),'#') 
					+ ' of ' + dbo.format#(@totalpages,'#') + ' Pages'
		,allow_edit = i.allow_edit
	from attendance_digitized_images i
	where attendance_id = @attendance_id
	and i.domain_id	= 3
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_drug_add =====

CREATE proc sp_bill_attendance_drug_add
(	 @attendance_id		bigint
	,@issue_dt			date
	,@physician_id		int			 = null
	,@dosage			varchar(300) = null
	,@invoice_item_id	bigint
	,@qty				int			 = 1
	,@error_number		int			 = 0	out
	,@error_message		sysname		 = null out)
as
begin
	declare 
		 @unit_price			decimal(20,2)
		,@product_package_id	int
		,@tran_log_id			bigint
		,@tariff_code_id		smallint
		,@BillingModuleID		smallint
		,@Payer					char(1)
		,@AccreditorBalance money = 0, @DrugBalance money = 0, @Difference money = 0, @PostingAmount money
		,@AccreditorID int, @ThresholdValue money = 0, @ThresholdServiceID int = 0
		,@Guid	uniqueidentifier = newid()
	
	select 
		 @tran_log_id = a.tran_log_id
		,@tariff_code_id = a.Tariff_Code_ID
		,@BillingModuleID = a.Billing_Module_ID
		,@Payer = dbo.get_product_payer(a.attendance_id, pp.product_type_id)
		,@AccreditorID		= isnull(a.Accreditor_ID,0)
		,@unit_price = dbo.product_cost_by_date(i.product_package_id, a.tariff_code_id,convert(date, a.Start_Dt))
		,@product_package_id = i.product_package_id
	from attendance a, Invoice_Items i, Product_Packages pp
	where a.attendance_id = @attendance_id
	and i.Product_Package_ID = pp.Product_Package_ID
	and i.Invoice_Item_ID = @invoice_item_id

	if(@AccreditorID > 0)
	begin
		select 
			@ThresholdValue = ThresholdValue
		from accreditors
		where Accreditor_ID = @AccreditorID
	end

	if ((@AccreditorID = 0) or (@Payer = 'P') or (@ThresholdValue = 0))
	begin
		begin try
			insert item_tran_details_2(tran_log_id,invoice_item_id,unit_amt, issue_dt, physician_id,usage, Qty, Payer)
			values (@tran_log_id, @invoice_item_id,@unit_price, @issue_dt, @physician_id, @dosage, @qty, @Payer)
		end try
		begin catch
				select @error_number = error_number(), @error_message = error_message()
		end catch

		return 0
	end

	select
		@AccreditorBalance = sum(Amt)
	from Attendance_Service
	where Attendance_ID = @attendance_id
	and payer = @Payer

	set @AccreditorBalance = isnull(@AccreditorBalance,0)

	select
		@DrugBalance = sum(Amt)
	from Attendance a, inventory v
	where a.Tran_Log_ID = v.tran_log_id
	and Attendance_ID = @attendance_id
	and Payer = @Payer

	set @DrugBalance = isnull(@DrugBalance,0)

	set @AccreditorBalance = @AccreditorBalance + @DrugBalance

	set @Difference = @ThresholdValue - @AccreditorBalance

	if (@Difference <= 0)
	begin
		begin try
			insert into item_tran_details_2(tran_log_id,invoice_item_id,unit_amt, issue_dt, physician_id,usage, Qty, Payer)
			values (@tran_log_id, @invoice_item_id,@unit_price, @issue_dt, @physician_id, @dosage, @qty, 'P')
		end try
		begin catch
				select @error_number = error_number(), @error_message = error_message()
		end catch

		return 0
	end

	set @PostingAmount = @qty * @unit_price

	if (@Difference >= @PostingAmount)
	begin
		begin try
			insert item_tran_details_2(tran_log_id,invoice_item_id,unit_amt, issue_dt, physician_id,usage, Qty, Payer)
			values (@tran_log_id, @invoice_item_id,@unit_price, @issue_dt, @physician_id, @dosage, @qty, @Payer)
		end try
		begin catch
				select @error_number = error_number(), @error_message = error_message()
		end catch

		return 0
	end

	select 
		@ThresholdServiceID = Service_ID
	from Service_List
	where Code = 'THRSHVAL'

	begin try
		select @unit_price = @Difference / @qty

		insert into item_tran_details_2(tran_log_id,invoice_item_id,unit_amt, issue_dt, physician_id,usage, Qty, Payer)
		values (@tran_log_id, @invoice_item_id,@unit_price, @issue_dt, @physician_id, @dosage, @qty, @Payer)

		select @unit_price = (@PostingAmount - @Difference) / @qty

		insert attendance_service
		(attendance_id,service_dt,service_id,frq,unit_amt,physician_id,Guid)
		select 
			 attendance_id  = @attendance_id
			,service_dt		= @issue_dt
			,service_id		= @ThresholdServiceID
			,frq			= @qty
			,unit_amt		= @unit_price
			,physician_id	= @physician_id
			,Guid			= @Guid
	end try
	begin catch
			select @error_number = error_number(), @error_message = error_message()
	end catch

	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_drug_add2 =====

CREATE proc sp_bill_attendance_drug_add2
(	 @attendance_id		bigint
	,@issue_dt			date
	,@physician_id		int			 = null
	,@dosage			varchar(300) = null
	,@invoice_item_id	bigint
	,@qty				int			 = 1
	,@RequestDateTime	datetime	 = null
	,@Guid				uniqueidentifier = null
	,@error_number		int			 = 0	out
	,@error_message		sysname		 = null out)
as
begin
	declare 
		 @unit_price			decimal(20,3)
		,@product_package_id	int
		,@tran_log_id			bigint
		,@tariff_code_id		smallint
		,@BillingModuleID		smallint
		,@Payer					char(1)
		,@AccreditorBalance money = 0, @DrugBalance money = 0, @Difference money = 0, @PostingAmount money
		,@AccreditorID int, @ThresholdValue money = 0, @ThresholdServiceID int = 0
		
	select 
		 @tran_log_id		= a.tran_log_id
		,@tariff_code_id	= a.Tariff_Code_ID
		,@BillingModuleID	= a.Billing_Module_ID
		,@RequestDateTime	= isnull(@RequestDateTime,getdate())
		,@Guid				= isnull(@Guid,newid())
		,@Payer				= dbo.get_product_payer(@attendance_id, pp.product_type_id)
		,@AccreditorID		= isnull(a.Accreditor_ID,0)
		,@product_package_id = i.product_package_id
		,@unit_price		= dbo.product_cost_by_date(@product_package_id, a.tariff_code_id,convert(date, a.Start_Dt))
	from attendance a, Invoice_Items i, Product_Packages pp
	where attendance_id = @attendance_id
	and i.Product_Package_ID = pp.Product_Package_ID
	and i.Invoice_Item_ID = @invoice_item_id

	if(@AccreditorID > 0)
	begin
		select 
			@ThresholdValue = ThresholdValue
		from accreditors
		where Accreditor_ID = @AccreditorID
	end

	-------------------------------POST TOPUP VALUE HERE --------------------------------
	begin try
		insert attendance_service
		(attendance_id,service_dt,service_id,frq,unit_amt,physician_id,Guid)
		select 
			 attendance_id  = @attendance_id
			,service_dt		= @issue_dt
			,service_id		= s.service_id
			,frq			= @qty
			,unit_amt		= s.Amt
			,physician_id	= @physician_id
			,Guid			= @Guid
		from dbo.fn_service_list(@tariff_code_id, @issue_dt) s
			,AccreditorProductTopUps t
		where s.Service_ID = t.TopUpServiceID
		and t.BillingModuleID = @BillingModuleID
		and t.ProductPackageID = @product_package_id
		and s.Amt = -1000
	end try
	begin catch
			select @error_number = error_number(), @error_message = error_message()
	end catch

	if ((@AccreditorID = 0) or (@Payer = 'P') or (@ThresholdValue = 0))
	begin
		begin try
			insert item_tran_details_2(tran_log_id,invoice_item_id,unit_amt, issue_dt, physician_id,usage, Qty,RequestDateTime, Guid,Payer)
			values (@tran_log_id, @invoice_item_id,@unit_price, @issue_dt, @physician_id, @dosage, @qty, @RequestDateTime, @Guid, @Payer)
		end try
		begin catch
				select @error_number = error_number(), @error_message = error_message()
		end catch

		return 0
	end


	select
		@AccreditorBalance = sum(Amt)
	from Attendance_Service
	where Attendance_ID = @attendance_id
	and payer = @Payer

	set @AccreditorBalance = isnull(@AccreditorBalance,0)

	select
		@DrugBalance = sum(Amt)
	from Attendance a, inventory v
	where a.Tran_Log_ID = v.tran_log_id
	and Attendance_ID = @attendance_id
	and Payer = @Payer

	set @DrugBalance = isnull(@DrugBalance,0)

	set @AccreditorBalance = @AccreditorBalance + @DrugBalance

	set @Difference = @ThresholdValue - @AccreditorBalance

	if (@Difference <= 0)
	begin
		begin try
			insert item_tran_details_2(tran_log_id,invoice_item_id,unit_amt, issue_dt, physician_id,usage, Qty,RequestDateTime, Guid,Payer)
			values (@tran_log_id, @invoice_item_id,@unit_price, @issue_dt, @physician_id, @dosage, @qty, @RequestDateTime, @Guid, 'P')
		end try
		begin catch
				select @error_number = error_number(), @error_message = error_message()
		end catch

		return 0
	end

	set @PostingAmount = @qty * @unit_price

	if (@Difference >= @PostingAmount)
	begin
		begin try
			insert item_tran_details_2(tran_log_id,invoice_item_id,unit_amt, issue_dt, physician_id,usage, Qty,RequestDateTime, Guid,Payer)
			values (@tran_log_id, @invoice_item_id,@unit_price, @issue_dt, @physician_id, @dosage, @qty, @RequestDateTime, @Guid, @Payer)
		end try
		begin catch
				select @error_number = error_number(), @error_message = error_message()
		end catch

		return 0
	end

	select 
		@ThresholdServiceID = Service_ID
	from Service_List
	where Code = 'THRSHVAL'

	begin try
		select @unit_price = @Difference / @qty

		insert item_tran_details_2(tran_log_id,invoice_item_id,unit_amt, issue_dt, physician_id,usage, Qty,RequestDateTime, Guid,Payer)
		values (@tran_log_id, @invoice_item_id,@unit_price, @issue_dt, @physician_id, @dosage, @qty, @RequestDateTime, @Guid, @Payer)

		select @unit_price = (@PostingAmount - @Difference) / @qty

		insert attendance_service
		(attendance_id,service_dt,service_id,frq,unit_amt,physician_id,Guid)
		select 
			 attendance_id  = @attendance_id
			,service_dt		= @issue_dt
			,service_id		= @ThresholdServiceID
			,frq			= @qty
			,unit_amt		= @unit_price
			,physician_id	= @physician_id
			,Guid			= @Guid
	end try
	begin catch
			select @error_number = error_number(), @error_message = error_message()
	end catch

	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_drug_delete =====

CREATE proc sp_bill_attendance_drug_delete
(@detail_log_id bigint
,@error_number int = 0 out
,@error_message sysname = null out)
as
begin

	select @error_message = '', @error_number = 0

	begin try
		if exists(select 1 from item_tran_details where detail_log_id = @detail_log_id)
		begin
			delete from item_tran_details where detail_log_id = @detail_log_id
		end
	
		if exists(select 1 from item_tran_details_2 where detail_log_id = @detail_log_id)
		begin
			delete from item_tran_details_2 where detail_log_id = @detail_log_id
			delete from attendance_service where Guid in (select Guid from Item_Tran_Details_2 where Detail_Log_ID = @DETAIL_LOG_ID)
		end
	end try
	begin catch
		select @error_message = error_message(), @error_number = error_number()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_drugs_request_available_view =====

CREATE proc sp_bill_attendance_drugs_request_available_view
(@attendance_id bigint, @request_date date, @search varchar(50) = '')
as
begin

	declare @tariff_code_id smallint

	select 
		@tariff_code_id = tariff_code_id 
	from attendance	
	where attendance_id = @attendance_id

	select top 20
		 product_package_id = pp.product_package_id
		,Description		= pt.Name
		,Category			= pc.Singular
		,Code				= pt.Code
		,QtyLeft			= dbo.fn_inventory_product_get_qty_left(pp.product_package_id, dbo.my_warehouse_id())
		,Rate				= dbo.format#(isnull(dbo.product_cost_by_date(pp.product_package_id, @tariff_code_id, @request_date),0),'#.##')
		,Payer				= dbo.get_product_payer(@attendance_id, pt.product_type_id)
		,btnAdd				= convert(sysname, '  ')
		,CategoryID			= pc.Category_ID
	from
		 product_packages pp
		,product_types pt
		,Product_SubCategory ps
		,Product_Category pc
		,packages p
		,products r
	where pp.Product_Type_ID = pt.Product_Type_ID
	and pp.Package_ID   =  p.Package_ID
	and pt.Product_ID =  r.Product_ID
	and r.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and pc.Category_ID in (1,2)
	and r.Active	 = 1
	and (pt.Name like '%' + @search + '%' 
		or pt.Code like '%' + @search + '%')
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_drugs_request_view =====

CREATE proc sp_bill_attendance_drugs_request_view
(@attendance_id bigint, @search varchar(50) = '')
as
begin

	declare @issued table(id int identity primary key, request_id numeric(30))
	declare @reqissued table(request_id numeric(30) primary key, issued bit not null)

	declare @BillingModuleID smallint, @StatusID int, @CreatedBy sysname, @CreatedOn datetime
	
	select
		 @BillingModuleID = Billing_Module_ID
		,@StatusID = Status_ID
	from attendance
	where Attendance_ID = @attendance_id

	select top 1
		@CreatedBy = Created_By, @CreatedOn = created_on 
	from attendance_product_requests
	where Attendance_ID = @attendance_id
	order by request_id
	

	insert @issued(request_id)
	select 
		p.request_id
	from fn_bill_drugs_prescribed(@attendance_id) p
	,fn_bill_drugs_given(@attendance_id) g
	where p.product_package_id = g.product_package_id
	and p.effect_dt	= g.effect_dt

	insert @reqissued(request_id, issued)
	select 
		 request_id
		,issued = convert(bit,(select count(1) from @issued where request_id = p.request_id))
	from fn_bill_drugs_prescribed(@attendance_id) p

	select
		 request_id  = r.request_id
		,RequestDate = dbo.format$(r.request_date, 'dd-MMM-yyyy')
		,Description = pt.Name
		,Category	 = pc.Singular
		,Code		 = pt.Code
		,Qty		 = r.qty
		,Dosage	     = case when pc.Category_ID = 1 then r.dosage else convert(nvarchar(50), r.qty) + ' Pcs' end
		,Physician   = (select name + ' (' + code + ')' from physicians where physician_id =   r.physician_id)
		,CreatedBy	 =  r.created_by + ' @ ' + dbo.format$(r.created_on,'hh:mm tt')
		,btnDelete	 = convert(sysname, '<')
		,Issued		 = i.issued
		,Action		 = convert(sysname,(case when i.issued = 0 and f.invoice_item_id is not null then 'Issue'
								when i.issued = 0 and f.invoice_item_id is null then 'Finished'
								when i.issued = 1 then ' ' end))
		,CategoryID	 = pc.Category_ID
	from attendance_product_requests r, @reqissued i
		,dbo.fn_bill_drugs_prescribed(@attendance_id) f
		,Products pd
		,Product_SubCategory ps
		,Product_Category pc
		,product_packages pp
		,product_types pt
		,packages p
		,Facility_Branches b
	where r.request_id = i.request_id
	and r.request_id = f.request_id
	and r.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and pp.Package_ID = p.Package_ID
	and r.branch_id = b.Branch_ID
	and r.attendance_id = @attendance_id
	and (pt.Name like '%' + @search + '%' 
		or pt.Code like '%' + @search + '%')
	and pc.Category_ID in (1,2)
	order by pc.Category_ID, r.request_id


	--if(@BillingModuleID = 2)
	--begin
	--	if(@StatusID = 1)
	--	begin
	--		select
	--			 request_id  = row_number() over(order by t.request_id)
	--			,RequestDate = t.RequestDate
	--			,Description = t.Description
	--			,Code		 = t.Code
	--			,Qty		 = t.Qty
	--			,Dosage	     = t.Dosage
	--			,Physician   = t.Physician
	--			,CreatedBy	 = t.CreatedBy
	--			,btnDelete	 = t.btnDelete
	--			,Issued		 = t.Issued
	--			,Action		 = t.Action
	--		from		
	--		(select
	--			 request_id  = 'A' + convert(nvarchar(50), m.uid)
	--			,RequestDate = dbo.format$(m.Date, 'dd/MMM/yyyy')
	--			,Description = m.Description
	--			,Code		 = m.Code
	--			,Qty		 = m.Quantity
	--			,Dosage	     = m.dosage
	--			,Physician   = @CreatedBy
	--			,CreatedBy	 = @CreatedBy + ' @ ' + dbo.format$(@CreatedOn,'hh:mm tt')
	--			,btnDelete	 = convert(sysname, '<')
	--			,Issued		 = convert(bit,1)
	--			,Action		 = convert(sysname,'Finished')
	--		from NHISClaims..[Medicines Claimed] m, NHISClaims..attendance ma
	--		where m.ClaimID = ma.ClaimID
	--		and ma.attendance_id = @attendance_id
	--		union all
	--		select
	--			 request_id  = 'B' + convert(nvarchar(50),r.request_id)
	--			,RequestDate = dbo.format$(r.request_date, 'dd/MMM/yyyy')
	--			,Description = pt.Name + ' (' + p.Description + ')'
	--			,Code		 = pt.Code
	--			,Qty		 = r.qty
	--			,Dosage	     = r.dosage
	--			,Physician   = (select name + ' (' + code + ')' from physicians where physician_id =   r.physician_id)
	--			,CreatedBy	 =  r.created_by + ' @ ' + dbo.format$(r.created_on,'hh:mm tt')
	--			,btnDelete	 = convert(sysname, '<')
	--			,Issued		 = i.issued
	--			,Action		 = convert(sysname,(case when i.issued = 0 and f.invoice_item_id is not null then 'Issue'
	--								 when i.issued = 0 and f.invoice_item_id is null then 'Finished'
	--								 when i.issued = 1 then ' ' end))
	--		from attendance_product_requests r, @reqissued i
	--			,dbo.fn_bill_drugs_prescribed(@attendance_id) f
	--			,product_packages pp
	--			,product_types pt
	--			,packages p
	--			,Facility_Branches b
	--		where r.request_id = i.request_id
	--		and r.request_id = f.request_id
	--		and r.product_package_id = pp.Product_Package_ID
	--		and pp.Product_Type_ID = pt.Product_Type_ID
	--		and pp.Package_ID = p.Package_ID
	--		and r.branch_id = b.Branch_ID
	--		and r.attendance_id = @attendance_id
	--		and pt.Name like '%Quinine Injection%'
	--		and (pt.Name like '%' + @search + '%' 
	--			or pt.Code like '%' + @search + '%'))t
	--	end
	--	if(@StatusID != 1)
	--	begin
	--		select
	--			 request_id  = r.request_id
	--			,RequestDate = dbo.format$(r.request_date, 'dd/MMM/yyyy')
	--			,Description = pt.Name + ' (' + p.Description + ')'
	--			,Code		 = pt.Code
	--			,Qty		 = r.qty
	--			,Dosage	     = r.dosage
	--			,Physician   = (select name + ' (' + code + ')' from physicians where physician_id =   r.physician_id)
	--			,CreatedBy	 =  r.created_by + ' @ ' + dbo.format$(r.created_on,'hh:mm tt')
	--			,btnDelete	 = convert(sysname, '<')
	--			,Issued		 = i.issued
	--			,Action		 = convert(sysname,(case when i.issued = 0 and f.invoice_item_id is not null then 'Issue'
	--								 when i.issued = 0 and f.invoice_item_id is null then 'Finished'
	--								 when i.issued = 1 then ' ' end))
	--		from attendance_product_requests r, @reqissued i
	--			,dbo.fn_bill_drugs_prescribed(@attendance_id) f
	--			,product_packages pp
	--			,product_types pt
	--			,packages p
	--			,Facility_Branches b
	--		where r.request_id = i.request_id
	--		and r.request_id = f.request_id
	--		and r.product_package_id = pp.Product_Package_ID
	--		and pp.Product_Type_ID = pt.Product_Type_ID
	--		and pp.Package_ID = p.Package_ID
	--		and r.branch_id = b.Branch_ID
	--		and r.attendance_id = @attendance_id
	--		and (pt.Name like '%' + @search + '%' 
	--			or pt.Code like '%' + @search + '%')
	--	end
	--end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_drugs_view =====

CREATE proc sp_bill_attendance_drugs_view
(@attendance_id bigint, @search varchar(50) = '')
as
begin
	select
		 detail_log_id = v.detail_log_id
		,IssueDate = dbo.format$(v.[date], 'dd-MMM-yyyy')
		,Description = pt.name
		,Category	= pc.Singular
		,Qty		= dbo.format_qty(abs(v.qty))
		,Rate		= dbo.format_money(abs(v.rate),0)
		,Amount		= dbo.format_money(abs(v.amt),0)
		,Dosage		= case when pc.Category_ID = 1 then v.usage else '' end
		,Physician	= (select name + ' (' + code + ')' from physicians where physician_id = v.physician_id)
		,BatchNo	= ci.part_no
		,ExpiryDate = dbo.format$(expiry_dt, 'dd-MMM-yyyy')
		,btnDelete  = convert(sysname, '   ')
		,Payer		= v.payer
		,CreatedBy  = v.create_by + ' @ ' +  dbo.format$(v.create_date,'hh:mm tt')
		,QtyLeft	= dbo.format_qty(dbo.fn_inventory_batch_get_qty_left(v.invoice_item_id, default))
		,CategoryID = pc.Category_ID
	from inventory v
	,invoice_items ci
	,invoice c
	,products pd
	,Product_SubCategory ps
	,Product_Category pc
	,product_packages pp
	,product_types pt
	,packages p
	,attendance a
	where v.invoice_item_id = ci.invoice_item_id
	and ci.invoice_id = c.invoice_id
	and v.product_package_id = pp.product_package_id
	and pp.product_type_id = pt.product_type_id
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and pp.package_id = p.package_id
	and v.tran_log_id = a.tran_log_id
	and a.attendance_id = @attendance_id
	and pc.Category_ID in (1,2)
	and ((pt.name like '%' + @search + '%')
		 or (ci.part_no like '%' + @search + '%')
		 or (c.invoice_no like '%' + @search + '%')
		)
	order by pc.Category_ID, v.detail_log_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_drugs_view_available =====

CREATE proc sp_bill_attendance_drugs_view_available
(@attendance_id bigint, @search varchar(50) = '', @issue_dt date = null)
as
begin

	declare @tran_log_id bigint

	select  @tran_log_id = tran_log_id from attendance	where attendance_id = @attendance_id

	select top 20
		 invoice_item_id	= d.invoice_item_id
		,Description		= convert(nvarchar(1000),pt.name)
		,Category			= convert(nvarchar(50),pc.Singular)
		,QtyLeft			= dbo.format_qty(d.qty)
		,Rate				= dbo.format_money(dbo.product_cost_by_date(d.product_package_id, t.tariff_code_id,convert(date,t.create_dt)),0)
		,ExpiryDate			= dbo.format_datetime(iv.expiry_dt, 'dd-MMM-yyyy')
		,BatchNo			= iv.part_no
		,InvoiceNo			= v.invoice_no
		,CategoryID			= pc.Category_ID
		,Payer				= dbo.get_product_payer(@attendance_id, pt.product_type_id)
		,btnAdd				= convert(sysname, '  ')
	from inventory_batch_display d
	,invoice_items iv
	,invoice v
	,product_packages pp
	,product_types pt
	,packages p
	,item_tran_log t
	,products r
	,Product_SubCategory ps
	,Product_Category pc
	where d.invoice_item_id = iv.invoice_item_id
	and iv.invoice_id = v.invoice_id
	and d.product_package_id = pp.product_package_id
	and pp.product_type_id = pt.product_type_id
	and pp.package_id = p.package_id
	and pt.Product_ID = r.Product_ID
	and r.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and r.Active	= 1
	and d.qty > 0
	and d.warehouse_id = dbo.my_warehouse_id()
	and t.tran_log_id = @tran_log_id
	and d.invoice_item_id not in
		(
 				select 
					invoice_item_id 
				from item_tran_details 
				where tran_log_id = @tran_log_id
				and issue_dt = @issue_dt
				and warehouse_id = dbo.my_warehouse_id()
					union all
				select 
					invoice_item_id 
				from item_tran_details_2
				where tran_log_id = @tran_log_id
				and issue_dt = @issue_dt
				and warehouse_id = dbo.my_warehouse_id()
		)
	and ((pt.name like '%' + @search + '%')
		 or (part_no like '%' + @search + '%')
		 or (invoice_no like '%' + @search + '%')
		)
	and pc.Category_ID in (1,2)
	order by pc.Category_ID, d.invoice_item_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_investigations_request_view =====
CREATE proc  sp_bill_attendance_investigations_request_view
(@attendance_id bigint
,@search varchar(100) = '')
as
begin
	select
		 request_id = a.request_id
		,RequestDate = dbo.format$(a.request_date ,'dd/MMM/yyyy')
		,Description = s.description  + '  (' + s.Code + ')'
		,Physician	 = (select  ph.name + '  (' + ph.code + ')' 
						from physicians ph 
						where physician_id = a.physician_id)
		,btnDelete = convert(sysname,'X')
		,CreatedBy = a.created_by + '  ' + dbo.format$(a.created_on ,'dd/MMM/yyyy  hh:mm tt') + ' ' +  fb.Name
	from attendance_service_requests a, Service_List s, service_groups sg
	, attendance t, Attendance_Status u, Service_Category sc, Facility_Branches fb
	where a.service_id = s.Service_ID
	and a.attendance_id = t.Attendance_ID
	and t.Status_ID = u.Status_ID
	and s.Category_ID = sc.Category_ID
	and sc.Group_ID = sg.Group_ID
	and a.branch_id = fb.Branch_ID
	and a.attendance_id = @attendance_id
	and sg.Group_ID = 2
	and s.Description like '%' + @search + '%'
	order by a.request_date, s.description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_investigations_view =====
CREATE proc sp_bill_attendance_investigations_view
(@attendance_id bigint)
as
begin
	declare @tariff_code_id smallint
	select @tariff_code_id = tariff_code_id from attendance	where attendance_id = @attendance_id

	select
		 inv_id = a.attendance_service_id
		,Accepted	= a.Accepted
		,[Print] = a.[Print]
		,Description = s.description + ' (' + s.code + ')'
		,Date = dbo.format$(a.service_dt, 'dd/MMM/yyyy')
		,Amount = dbo.format_money(a.amt,0)
		,Payer = a.payer
		,Result = (case m.can_view when 0 then  convert(varchar(300),'XXXXXXXXXX') else a.result end)
		,Normal = (case m.can_view when 0 then  convert(varchar(300),'XXXXXXXXXX') else a.normal end)
		,Remarks = (case m.can_view when 0 then  convert(varchar(300),'XXXXXXXXXX') else a.remarks end)
		,btnDelete = convert(sysname, '   ')
		,CreatedBy = a.create_by + '  ' + dbo.format$(a.create_dt ,'hh:mm tt')
		,AcceptedBy = a.AcceptedBy + '  ' + dbo.format$(a.DateAccepted ,'hh:mm tt')
	from attendance_service a
	, dbo.fn_service_list(@tariff_code_id, dbo.today()) s
	,Facility_Branches fb
	,app_menu m
	where a.service_id = s.service_id
	and a.Branch_ID = fb.Branch_ID
	and a.attendance_id = @attendance_id
	and m.menu_id = 38
	and s.group_id = 2
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_misc_add =====
create proc sp_bill_attendance_misc_add
(
	 @attendance_id bigint
	,@service_dt	date
	,@service_id	int
	,@frq			int
	,@error_number  int		= 0	   out
	,@error_message sysname = null out
)
as
begin
	declare @tariff_code_id smallint, @date date
	
	select 
		 @tariff_code_id	= tariff_code_id 
		,@date				= start_dt
		,@error_number		= 0
		,@error_message		= ''
	from attendance 
	where attendance_id = @attendance_id
	
	begin try
		insert into attendance_service(attendance_id,service_dt,service_id,frq,unit_amt)
		select 
			 attendance_id = @attendance_id
			,service_dt = @service_dt
			,service_id = s.service_id
			,frq  = @frq
			,unit_amt = s.amt
		from dbo.fn_service_list(@tariff_code_id, @date) s
		where s.service_id = @service_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_misc_view =====
CREATE proc  sp_bill_attendance_misc_view
(@attendance_id bigint)
as
begin
	declare @tariff_code_id smallint

	select 
		@tariff_code_id = tariff_code_id 
	from attendance 
	where attendance_id = @attendance_id
	
	select
		 misc_id		= a.attendance_service_id
		,Description	= s.description + ' (' + s.code + ')'
		,Date			= dbo.format_datetime(a.service_dt, 'dd/MMM/yyyy')
		,Frq			= dbo.format_qty(a.frq)
		,Rate			= dbo.format_money(a.unit_amt,0)
		,Amount			= dbo.format_money(a.amt,0)
		,Payer			= a.payer
		,CreatedBy		= convert(varchar(300),a.create_by + '  ' + dbo.format$(a.create_dt ,'dd/MMM/yyyy  hh:mm tt') + ' ' +  fb.Name)
		,btn			= convert(sysname, '  ')
	from attendance_service a
	,dbo.fn_service_list(@tariff_code_id, dbo.today()) s
	,Facility_Branches fb
	where a.service_id = s.service_id
	and a.Branch_ID = fb.Branch_ID
	and a.attendance_id = @attendance_id
	and s.group_id = 5
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_payments_view =====
CREATE proc [dbo].[sp_bill_attendance_payments_view]
(@attendance_id bigint)
as
begin
	declare @charge decimal(20,2)

  declare @tbl table 
		(id					int identity primary key
		,receipt_id			bigint			null
		,date				date			  null
		,description		varchar(300)  not null
		,debit				decimal(20,2) default(0)	not null
		,credit				decimal(20,2) default(0)	not null
		,amt				decimal(20,2) default(0)	not null
		,balance			decimal(20,2) default(0)	not null
		,entity_category_id	tinyint	 default(0)			not null
		,entity_group_id	int		 default(0)			not null
		,[entity_id]		bigint	 default(0)			not null
		,list_id			bigint	 default(0)			not null
		,charge_code		smallint default(0)			not null
		,cashier			varchar(500)	null)


		set @charge = dbo.fn_attendance_charge(@attendance_id, 10,'P')
		insert into @tbl(description, debit,amt)
		select 
			 description = 'Total Cost of Attendance'
			,debit = isnull(@charge,0) 
			,amt = isnull(@charge * -1,0)

	insert into @tbl(receipt_id, date,description,debit,credit, amt
					,entity_category_id, entity_group_id, [entity_id], list_id, charge_code, cashier)
	select
		 receipt_id			 = h.Receipt_ID
		,date				 = h.Payment_Dt
		,description		 = isnull(rtrim(ltrim(h.Description)), j.Description)
		,debit				 = isnull((case when j.Value = -1 then h.Amt else 0 end),0)
		,credit				 = isnull((case when j.Value = 1 then h.Amt else 0 end),0)
		,Amt				 = isnull(h.Amt * j.Value,0)
		,entity_category_id	 = h.entity_category_id
		,entity_group_id	 = h.entity_group_id
		,[entity_id]		 = h.[entity_id]
		,list_id			 = h.list_id
		,charge_code		 = h.charge_code
		,cashier			 = h.Create_By + '   ' + dbo.format$(h.Create_Dt,'dd/MMM/yyyy hh:mm tt') + '   ' + b.Name
	from Patient_Pmt_History h, Payment_Journal j, Facility_Branches b
	where h.Journal_ID =  j.Journal_ID
	and h.Branch_ID = b.Branch_ID
	and h.attendance_id = @attendance_id
	order by receipt_id

	update @tbl set balance = (select isnull(sum(amt),0) from @tbl where id <= t.id) from @tbl t

	select
		 id			= t.id 
		,ReceiptNo   = t.receipt_id
		,Date		 = dbo.format$(t.date,'dd/MMM/yyyy')
		,Description = t.description
		,Debit		 = dbo.format#(t.debit,'#.##')
		,Credit		 = dbo.format#(t.credit,'#.##')
		,Balance	 = dbo.format#(t.balance,'#.##')
		,Cashier	 = t.cashier
		,charge_code
		,entity_category_id
		,entity_group_id
		,[entity_id]
		,list_id
		,btn				= convert(sysname, '  ')
		,ImageKey			= convert(sysname, 'Receipt')
	from @tbl t
	order by id

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_pmtrev_list =====

create proc sp_bill_attendance_pmtrev_list
as
begin
	select
		 ptype_id = convert(bit,0)
		,description = convert(sysname,'Payment')
		union all
	select
		 ptype_id = convert(bit,1)
		,description = convert(sysname,'Reversal')
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_service_add =====
CREATE proc sp_bill_attendance_service_add
	(@attendance_id	bigint
	,@service_dt	date
	,@service_id	int
	,@physician_id	int		= null
	,@error_number	int		= 0	   out
	,@error_message	sysname	= null out)
as
begin
	declare @tariff_code_id smallint, @BillingModuleID smallint
	,@date date, @frq int = 1, @AttendanceTypeID smallint, @Flag int = 0
	
	select 
		 @tariff_code_id	= tariff_code_id 
		,@date				= start_dt
		,@error_number		= 0
		,@error_message		= ''
		,@frq				= 1
		,@AttendanceTypeID  = Attendance_Type_ID
		,@BillingModuleID = Billing_Module_ID
	from attendance 
	where attendance_id = @attendance_id

	if ((@AttendanceTypeID = 6) and (@BillingModuleID = 2))
	begin
		select @Flag = count(1) from ANCServiceTable where ServiceID = @service_id
		
		if(@Flag != 0)
		begin
			begin try
				insert attendance_service
				(attendance_id,service_dt,service_id,frq,unit_amt,physician_id,payer,billing_module_id,tariff_code_id)
				select 
					 attendance_id  = @attendance_id
					,service_dt		= @service_dt
					,service_id		= s.ServiceID
					,frq			= @frq	
					,unit_amt		= s.Rate
					,physician_id	= @physician_id
					,Payer			= 'P'
					,Billing_Module_ID = a.Billing_Module_ID
					,Tariff_Code_ID = a.Tariff_Code_ID
				from ANCServiceTable s, attendance a
				where s.ServiceID = @service_id
				and a.Attendance_ID = @attendance_id
			end try
			begin catch
				select @error_number = error_number(), @error_message = error_message()
			end catch
			return @error_number
		end
	end

	begin try
		insert attendance_service
		(attendance_id,service_dt,service_id,frq,unit_amt,physician_id,payer,billing_module_id,tariff_code_id)
		select 
			 attendance_id  = @attendance_id
			,service_dt		= @service_dt
			,service_id		= s.service_id
			,frq			= @frq
			--,unit_amt		= (case when s.Category_ID = 4 and @AttendanceTypeID = 6 then 0 else s.amt end)
			
			,unit_amt		= s.amt
	
			,physician_id	= @physician_id
			,Payer			= dbo.get_service_payer(@attendance_id,s.Service_ID)
			,Billing_Module_ID = a.Billing_Module_ID
			,Tariff_Code_ID = a.Tariff_Code_ID
		from dbo.fn_service_list(@tariff_code_id, @date) s, attendance a
		where s.service_id = @service_id
		and a.Attendance_ID = @attendance_id
		
		insert attendance_service
		(attendance_id,service_dt,service_id,frq,unit_amt,physician_id,payer,billing_module_id,tariff_code_id)
		select 
			 attendance_id  = @attendance_id
			,service_dt		= @service_dt
			,service_id		= s.service_id
			,frq			= @frq
			,unit_amt		= s.Amt
			,physician_id	= @physician_id
			,Payer			= dbo.get_service_payer(@attendance_id,t.TopUpServiceID)
			,BillingModuleID = a.Billing_Module_ID
			,Tariff_Code_ID = a.Tariff_Code_ID
		from dbo.fn_service_list(@tariff_code_id, @date) s, AccreditorServiceTopUps t,Attendance a
		where s.Service_ID = t.TopUpServiceID
		and a.Attendance_ID = @attendance_id
		and t.ServiceID = @service_id
		and s.Amt > 0
			
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_service_delete =====

create proc sp_bill_attendance_service_delete
(@attendance_service_id bigint
,@error_number int = 0 out
,@error_message sysname = null out)
as
begin

	select @error_message = '', @error_number = 0

	begin try
		delete from attendance_service where attendance_service_id = @attendance_service_id
	end try
	begin catch
		select @error_message = error_message(), @error_number = error_number()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_service_requests_available_view =====
CREATE proc sp_bill_attendance_service_requests_available_view
(@attendance_id bigint
,@request_date	date
,@group_id		int 
,@search		varchar(100) = '')
as
begin

	declare @tariff_code_id smallint

	select 
		@tariff_code_id = tariff_code_id 
	from attendance	
	where attendance_id = @attendance_id

	select
		 service_id  = sl.Service_ID
		,[Group]	 = sl.Group_Desc	
		,Category	 = sl.Category_Desc
		,Description = sl.Description + '(' + sl.Code + ')'
		,Rate		 = dbo.format#(sl.Amt,'#.##')
		,Payer		 = dbo.get_service_payer(@attendance_id, sl.Service_ID)
		,btnAdd		 = convert(sysname, '   ')
	from dbo.fn_service_list(@tariff_code_id, @request_date) sl
	where  sl.Group_ID = @group_id
	and sl.Service_ID not in (select service_id 
								from attendance_service_requests 
								where attendance_id = @attendance_id
								and request_date = @request_date)
	and sl.Description 	like '%' + @search + '%'
	order by sl.description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_service_view_available =====

CREATE proc [dbo].[sp_bill_attendance_service_view_available]
(@attendance_id bigint
,@group_id tinyint
,@search varchar(50)
,@service_dt date = null)
as
begin
	declare @tariff_code_id smallint, @date date

	select 
		  @tariff_code_id = tariff_code_id
		 ,@date =  start_dt
		 ,@service_dt = isnull(@service_dt, getdate())
	from attendance 
	where attendance_id = @attendance_id
	
	select top 20
		 service_id
		,Description =  description + ' (' + code + ')'
		,Rate = dbo.format_money(amt,0)
		,Payer		 = dbo.get_service_payer(@attendance_id, Service_id)
		,btnAdd		 = convert(sysname, '  ')
	from dbo.fn_service_list(@tariff_code_id,@date)
	where group_id = @group_id
	and service_id not in
	(select 
		service_id 
	from attendance_service
	where attendance_id = @attendance_id
	and service_dt = @service_dt)
	and (description like '%' + @search + '%'
		 or code like '%' + @search + '%'
		)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_treatment_request_view =====
CREATE proc  [dbo].[sp_bill_attendance_treatment_request_view]
(@attendance_id bigint
,@search varchar(100) = '')
as
begin
	select
		 request_id = a.request_id
		,RequestDate = dbo.format$(a.request_date ,'dd/MMM/yyyy')
		,Description = s.description  + '  (' + s.Code + ')'
		,Category	= sc.Description
		,Physician	 = (select  ph.name + '  (' + ph.code + ')' 
						from physicians ph 
						where physician_id = a.physician_id)
		,btnDelete = convert(sysname, '   ')
		,CreatedBy = a.created_by + '   ' + dbo.format$(a.created_on ,'dd/MMM/yyyy  hh:mm tt') + '  ' +  fb.Name
	from attendance_service_requests a, Service_List s, service_groups sg
	, attendance t, Attendance_Status u, Service_Category sc, Facility_Branches fb
	where a.service_id = s.Service_ID
	and a.attendance_id = t.Attendance_ID
	and t.Status_ID = u.Status_ID
	and s.Category_ID = sc.Category_ID
	and sc.Group_ID = sg.Group_ID
	and a.branch_id = fb.Branch_ID
	and a.attendance_id = @attendance_id
	and sg.Group_ID = 3
	and s.Description like '%' + @search + '%'
	order by a.request_date, s.description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_treatment_view =====
CREATE proc  [dbo].[sp_bill_attendance_treatment_view]
(@attendance_id bigint)
as
begin
	declare @tariff_code_id smallint
	select @tariff_code_id = tariff_code_id from attendance	where attendance_id = @attendance_id

	select
		 proc_id = a.attendance_service_id 
		,Description = s.description + ' (' + s.code + ')'
		,Date = dbo.format$(a.service_dt, 'dd/MMM/yyyy')
		,Amount = dbo.format_money(a.amt,0)
		,Payer = a.payer
		,btnDelete = convert(sysname, '   ')
		,CreatedBy = a.create_by + ' @ ' + dbo.format$(a.create_dt ,'hh:mm tt')
	from attendance_service a
	, dbo.fn_service_list(@tariff_code_id, dbo.today()) s
	,Facility_Branches fb
	where a.service_id = s.service_id
	and a.attendance_id = @attendance_id
	and a.Branch_ID = fb.Branch_ID
	and s.group_id = 3
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_view_patient_payment_breakdown =====
CREATE proc sp_bill_attendance_view_patient_payment_breakdown
(@attendance_id bigint, @charge_code int)
as
begin
	declare 
		 @flag			int = 1
		,@count			int = 0
		,@payments		decimal(20,2) = 0
		,@header		varchar(300)  = ''
		,@total_desc	varchar(300) = ''

	declare @tbl table
				(
					 [id]			int identity primary key
					,[date]			date
					,[description]	varchar(300)
					,debit			decimal(20,2) default(0) not null
					,credit			decimal(20,2) default(0) not null
					,bal			decimal(20,2) default(0) not null
					,entity_category_id	tinyint
					,entity_group_id		int
					,[entity_id]	bigint
					,list_id		bigint
					,charge_code	int
				)

	select 
		@header = convert(varchar(300),'Break Down On ' + description)
	from charge_codes
	where charge_code = @charge_code

	select
		@payments = isnull(sum(amt * effect), 0)
	from dbo.fn_attendance_payment_items_ext(@attendance_id,@charge_code)

	insert into @tbl(date,description,debit,entity_category_id,entity_group_id,[entity_id],list_id, charge_code)
	select
		 date,description,amt
		,entity_category_id
		,entity_group_id
		,[entity_id]
		,list_id
		,charge_code
		from dbo.fn_attendance_charge_items_ext(@attendance_id,@charge_code,'P')

	select 
		@total_desc = (case when left(description,5) = 'Total' then description else 'Total ' + description end)
	from charge_codes 
	where charge_code = @charge_code

	insert into @tbl(description, debit,credit,entity_category_id,entity_group_id,[entity_id],list_id, charge_code)
	select
		 description		= @total_desc
		,debit				= (case when @payments < 0 then @payments else 0 end)
		,credit				= (case when @payments > 0 then @payments else 0 end)
		,entity_category_id = category_id 
		,entity_group_id    = group_id
		,[entity_id]		= 0
		,list_id			= 0
		,charge_code		= @charge_code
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



	select
		 id					= t.id
		,Date				= isnull(dbo.format$(date,'dd/MMM/yyyy'),'')
		,Description		= t.description
		,Debit				= (case when t.debit = 0 then '' else  dbo.format#(t.debit, '#.##') end)
		,Credit				= (case when t.credit = 0 then '' else  dbo.format#(t.credit, '#.##') end)
		,Balance			= dbo.format#(t.bal, '#.##')
		,charge_code		= t.charge_code
		,entity_category_id = t.entity_category_id
		,entity_group_id	= t.entity_group_id
		,[entity_id]		= t.[entity_id]
		,list_id			= t.list_id
		,Header				= @header
		,btn				= convert(sysname, '  ')
		,ImageKey			= convert(sysname, 'PayCash')
	from @tbl t
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_attendance_view_patient_summary =====

CREATE proc sp_bill_attendance_view_patient_summary
(@attendance_id bigint)
as
begin
	declare @amt_bill decimal(20,2), @amt_payed decimal(20,2)

	declare @tbl table(id int identity primary key
					  ,description	varchar(300)  null
					  ,debit		decimal(20,2) null
					  ,credit		decimal(20,2) null
					  ,balance		decimal(20,2) null
					  ,charge_code  smallint	  null)

	select
		@amt_payed = isnull(sum(h.Amt * j.Value),0)
	from Patient_Pmt_History h, Payment_Journal j
	where h.Journal_ID = j.Journal_ID
	and h.attendance_id = @attendance_id

	insert into @tbl(description,debit,charge_code)
	select
			 description = c.description
			,debit	 = dbo.fn_attendance_charge(@attendance_id, c.charge_code,'P')
			,charge_code = c.charge_code
	from charge_codes c
	where c.parent_code = 11
	order by charge_code

	insert into @tbl(description,balance,charge_code)
	select
			 description = c.description
			,balance	 = dbo.fn_attendance_charge(@attendance_id, c.charge_code,'P') * -1
			,charge_code = c.charge_code
	from charge_codes c
	where c.charge_code = 11

	insert into @tbl(description) values('')

	insert into @tbl(description,debit,charge_code)
	select
			 description = c.description
			,debit	 = dbo.fn_attendance_charge(@attendance_id, c.charge_code,'P')
			,charge_code = c.charge_code
	from charge_codes c
	where c.parent_code = 12
	order by charge_code

	insert into @tbl(description,balance,charge_code)
	select
			 description = c.description
			,balance	 = dbo.fn_attendance_charge(@attendance_id, c.charge_code,'P') * -1
			,charge_code = c.charge_code
	from charge_codes c
	where c.charge_code = 12

	insert into @tbl(description) values('')

	insert into @tbl(description,balance,charge_code)
	select
			 description = c.description
			,balance	 = dbo.fn_attendance_charge(@attendance_id, c.charge_code,'P') * -1
			,charge_code = c.charge_code
	from charge_codes c
	where c.charge_code = 10
	
	set @amt_bill = dbo.fn_attendance_charge(@attendance_id, 10,'P')

	insert into @tbl(description) values('')

	insert into @tbl(description,credit) 
	select 
		 description = 'Total Payments Made'
		,patient	 = @amt_payed


	insert into @tbl(description,balance) 
	select 
		 description = 'Amount to Pay Now'
		,patient	 = @amt_payed - @amt_bill


	select 
		 id			 = t.id
		,btn		 = convert(sysname, '  ')
		,Description = t.description
		,Debit		 = dbo.format#(t.debit,'#.##')
		,Credit		 = dbo.format#(t.credit,'#.##')
		,Balance	 = dbo.format#(t.balance,'#.##')
		,charge_code = t.charge_code
		,ImageKey			= convert(sysname, 'CalcRecord')
	from @tbl t

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_diagnosis_view =====

------------------------------------------------Audit Diagnosis----------------------------------------
CREATE proc [dbo].[sp_bill_diagnosis_view]
(@attendance_id bigint)
as
begin

	declare @BillingModuleID smallint, @StatusID int, @CreatedBy sysname, @CreatedOn datetime
	
	select
		 @BillingModuleID = Billing_Module_ID
		,@StatusID = Status_ID
	from attendance
	where Attendance_ID = @attendance_id

	select top 1
		@CreatedBy = Create_By, @CreatedOn = Create_Dt 
	from attendance_diagnosis
	where Attendance_ID = @attendance_id
	order by ID

	if(@BillingModuleID != 2)
	begin	
		select 
			 Did = a.id
			,DDescription = d.diagnosis + ' (' + d.icd + ')'
			,btnDelete = convert(sysname, '<')
			,DPhysician = convert(varchar(200),isnull((select name + ' (' + code + ')' 
						   from physicians 
						   where physician_id = a.physician_id),''))
			,DDate =  dbo.format$(a.diagnosis_dt,'dd/MMM/yy')
			,DAmount = dbo.format_money(a.amt,0)
			,Dcreated = a.create_by + ' @ ' +  dbo.format$(a.Create_Dt, 'hh:mm tt') 
		from attendance_diagnosis a, vw_diagnosis_list d, facility_branches b
		where a.diagnosis_id = d.diagnosis_id
		and a.branch_id = b.branch_id
		and a.attendance_id = @attendance_id
	end
	
	if(@BillingModuleID = 2)
	begin
		if(@StatusID = 1)
		begin	
			select 
				 Did = convert(bigint,td.sysid)
				,DDescription = convert(varchar(200), td.description) + ' (' + td.icd + ')'
				,btnDelete = convert(sysname, '<')
				,DPhysician = convert(varchar(200),'')
				,DDate =  dbo.format$(d.FirstVisit,'dd/MMM/yy')
				,DAmount = dbo.format_money(td.Amount,0)
				,Dcreated = @CreatedBy + ' @ ' +  dbo.format$(@CreatedOn, 'hh:mm tt') 
				from NHISClaims..Diagnosis td, NHISClaims..attendance d
				where td.ClaimID = d.ClaimID
				and d.Attendance_ID = @attendance_id
		end
		
		if(@StatusID != 1)
		begin	
			select 
				 Did = a.id
				,DDescription = d.diagnosis + ' (' + d.icd + ')'
				,btnDelete = convert(sysname, '<')
				,DPhysician = convert(varchar(200),isnull((select name + ' (' + code + ')' 
							   from physicians 
							   where physician_id = a.physician_id),''))
				,DDate =  dbo.format$(a.diagnosis_dt,'dd/MMM/yy')
				,DAmount = dbo.format_money(a.amt,0)
				,Dcreated = a.create_by + ' @ ' +  dbo.format$(a.Create_Dt, 'hh:mm tt') 
			from attendance_diagnosis a, vw_diagnosis_list d, facility_branches b
			where a.diagnosis_id = d.diagnosis_id
			and a.branch_id = b.branch_id
			and a.attendance_id = @attendance_id
		end
	end	
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_general_view =====

CREATE proc sp_bill_general_view
(@attendance_id bigint)
as
begin
	select 
		 attendance_id	= a.attendance_id
		,BDescription	= convert(varchar(200), convert(varchar(50), a.attendance_id) + ' - ' + p.full_name)
		,BName			= p.full_name
		,BPhoto			= p.photo
		,BGender		= p.gender
		,BAge			= dbo.get_age(p.birth_dt, a.start_dt)
		,BFolder		= p.folder_no
		,BMobile		= p.Mobile_No
		,BBalance		= p.Balance
		,BattendanceNo  = a.attendance_id
		,BModeOfPay		= convert(varchar(50), pm.shortname)
		,BCardNo		= c.card_no
		,BPayer			= isnull((select name from accreditors where accreditor_id = a.accreditor_id),'Patient')
		,BStatus		= s.description
		,BType			= t.description
		,BOpdIpd		= oi.code
		,BOutcome		= o.description
		,BTariffCode	= tc.description
		,BDiagnosis		= d.name
		,BStartDate		= dbo.format_date(a.start_dt, 'dd-MMM-yy')
		,BEndDate		= dbo.format_date(a.end_dt, 'dd-MMM-yy')
		,BDuration		= dbo.format_qty(datediff(day,a.start_dt,a.end_dt)) + ' day(s)'
		,BTransFacility = tf.description
		,BReferFacility = rf.description
		,BTransID		= a.tran_log_id
		,BPatientID		= p.Patient_ID
		,BOriginBranch  = (select name from facility_branches where branch_id = a.origin_branch_id)
		,BCreatedBy		= a.create_by
		,BCreatedDate	= dbo.format_date(a.create_dt, 'dd-MMM-yy')
		,diagnostic		= a.diagnostic
		,pharmacy		= a.pharmacy
		,allinc			= a.allinc
		,unbundled		= a.unbundled
		,ward			= convert(varchar(300),isnull((select
								  ww.name
						    from wards ww, facility_branches wb 
							where ww.branch_id = wb.branch_id
							and ww.ward_id = a.ward_id), 'Not Admitted'))
		,Physician		= convert(varchar(200), isnull((select name from physicians where physician_id = a.physician_id),'< Unknown >'))
		,Diagnosis		= d.Name + ' (' + d.Code + ')'
	from attendance a
		,vw_patient_2 p
		,billing_modules b
		,facility_branches fb
		,patient_cards c
		,opd_ipd oi
		,attendance_types t
		,attendance_status s
		,outcome o
		,tariff_codes tc
		,diagnosis_list d
		,referral_facility tf
		,referral_facility rf
		,Payment_Modes pm
	where a.patient_id = p.patient_id
	and a.card_id = c.card_id
	and a.opd_ipd_id = oi.opd_ipd_id
	and a.attendance_type_id =  t.attendance_type_id
	and a.status_id = s.status_id
	and a.outcome_id = o.outcome_id
	and a.billing_module_id = b.billing_module_id
	and a.payment_mode_id = pm.Payment_Mode_ID
	and a.tariff_code_id = tc.tariff_code_id
	and a.diagnosis_id = d.diagnosis_id
	and a.current_branch_id = fb.branch_id
	and a.referral_facility_id = rf.facility_id
	and a.transfer_facility_id = tf.facility_id
	and a.attendance_id = @attendance_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_general_visits_view =====
CREATE proc sp_bill_general_visits_view
(@attendance_id bigint)
as
begin
	select
		 Bvisit_id = v.visit_id 
		,BtnDelete  = convert(sysname, '   ')
		,BDescription = convert(varchar(500),
						dbo.number_to_position(row_number() over(order by v.visit_dt)) + ' Visited on '  
					  + dbo.format_datetime(v.visit_dt, 'ddd dd/MMM/yy') + ' ' +  dbo.format_datetime(v.visit_tm,'hh:mm tt')
					  + ' at ' + b.name
					  + ', Received by ' + v.create_by)
	from attendance_visits v, facility_branches b
	where v.branch_id = b.branch_id
	and v.attendance_id = @attendance_id
	order by v.visit_dt
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_report_prescribed_drugs =====

create proc sp_bill_report_prescribed_drugs
(@attendance_id bigint)
as
begin
		select
			 Facility		= b.name
			,Address		= b.address
			,Phone			= b.phone_1
			,AttendanceId	= a.attendance_id
			,CDate			= dbo.format$(a.start_dt,'dd MMM,yyyy')
			,CTime			= dbo.format$(a.start_tm, 'hh:mm tt')
			,FolderNo		= p.folder_no
			,Name			= p.full_name
			,Gender			= p.gender
			,Age			= p.age
			,Breakdown		= dbo.fn_prescription_breakdown(@attendance_id)
	from attendance a, vw_patient_1 p, facility_branches b
	where a.patient_id = p.patient_id
	and a.origin_branch_id = b.branch_id
	and a.attendance_id  = @attendance_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_security_view =====

CREATE proc sp_bill_security_view
(@attendance_id bigint)
as
begin
		select
			 visit_view			= dbo.fn_has_menu_permit(30,default,'View')
			,visit_update		= dbo.fn_has_menu_permit(30,default,'Update')
			,general_update		= dbo.fn_has_menu_permit(7,default,'Update')
			,status_update		= dbo.fn_has_menu_permit(7,default,'Update')

			,vitals_view		= dbo.fn_has_menu_permit(21,default,'View')
			,vitals_update		= dbo.fn_has_menu_permit(21,default,'Update')

			,diag_view			= dbo.fn_has_menu_permit(18,default,'View')
			,symp_update		= dbo.fn_has_menu_permit(18,default,'Update')
			,diag_update		= dbo.fn_has_menu_permit(18,default,'Update')
			,diag_pad_update	= dbo.fn_has_menu_permit(39,default,'Update')

			,lab_view			= dbo.fn_has_menu_permit(4,default,'View')
			,lab_update			= dbo.fn_has_menu_permit(4,default,'Update')
			,lab_update_req		= dbo.fn_has_menu_permit(40,default,'Update')

			,treat_view			= dbo.fn_has_menu_permit(20,default,'View')
			,treat_update		= dbo.fn_has_menu_permit(20,default,'Update')
			,treat_update_req	= dbo.fn_has_menu_permit(41,default,'Update')

			,drugs_view			= dbo.fn_has_menu_permit(11,default,'View')
			,drugs_update		= dbo.fn_has_menu_permit(11,default,'Update')
			,drugs_update_req	= dbo.fn_has_menu_permit(42,default,'Update')

			,misc_view			= dbo.fn_has_menu_permit(43,default,'View')
			,misc_update		= dbo.fn_has_menu_permit(43,default,'Update')
			,misc_update_req	= dbo.fn_has_menu_permit(44,default,'Update')

			,payments_view		= dbo.fn_has_menu_permit(35,default,'View')
			,payments_Update	= dbo.fn_has_menu_permit(35,default,'Update')
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_service_detail_view =====
create proc sp_bill_service_detail_view
(@attendance_service_id bigint)
as
begin
	select 
		 id = a.Attendance_Service_ID
		,Description = convert(varchar(300), s.Description)
	from Attendance_Service a, Service_List s
	where a.Service_ID = s.Service_ID
	and a.Attendance_Service_ID = @attendance_service_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_service_update_result =====

create proc sp_bill_service_update_result
(
	 @attendance_service_id bigint
	,@result				varchar(300)
	,@normal				varchar(300) = null
	,@remarks				varchar(300) = null
	,@result_date			datetime
	,@error_number			int  = 0	 out
	,@error_message			sysname = '' out
)
as
begin
	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update Attendance_Service set 
			 result = @result
			,normal = @normal
			,remarks = @remarks
			,result_date = @result_date
		where Attendance_Service_ID = @attendance_service_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

/*
select * from App_Menu
where Description like '%summary%'

declare 
	 @error_number int
	,@error_message sysname = ''
	,@attendance_id bigint = 10041
	,@status_id smallint = 1

exec sp_bill_update_status 
 @attendance_id = @attendance_id
, @status_id  = @status_id
, @error_number = @error_number out
, @error_message = @error_message out

select @error_message, @error_number

10039

select top 20
* 
from Attendance
where Status_ID = 1


update attendance set Status_ID = 2 where attendance_id = 10041

select * from App_Menu_Users
select * from  App_Menu_Groups
select Menu_ID,Description from App_Menu
where Group_ID = 2


select * from Item_Tran_Log where Tran_Log_ID in
(select Tran_Log_ID from attendance where attendance_id = 10041)

select top 20  * from Item_Tran_Log


select * from Tran_Status
select * from Attendance_Status
*/

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_bill_update_status =====

CREATE proc sp_bill_update_status
(
	 @attendance_id bigint
	,@status_id		smallint
	,@error_number	int		= 0  out
	,@error_message sysname = '' out
)
as
begin
	declare 
		 @billing_module	smallint
		,@tran_log_id		bigint
		,@cur_status_id		smallint = 0
		,@flag				int		 = 0
		,@allow_update		bit		 = 0

	select
		 @error_number	 = 0
		,@error_message	 = 'Successfull !!'
	
	select 
		@flag = count(1)
	from attendance
	where attendance_id = @attendance_id

	if (@flag = 0)
	begin
		select 
		 @error_number = -1
		,@error_message = 'Attendance# does not Exist !!'

		return @error_number
	end

	select 
		 @billing_module = a.Billing_Module_ID
		,@tran_log_id	 = a.Tran_Log_ID
		,@cur_status_id	 = a.status_id
		,@allow_update	 = s.Allow_Update
	from Attendance a, Attendance_Status s
	where a.Status_ID = s.Status_ID
	and a.Attendance_ID = @attendance_id

	if (@cur_status_id = @status_id)
	begin
		select 
			 @error_number = -1
			,@error_message = 'No New Attendance Status Change !!'

		return @error_number
	end

	begin tran trn

		begin try
			update Item_Tran_Log set 
				Status_ID = @status_id
			where Tran_Log_ID = @tran_log_id
		end try
		begin catch
			select 
				 @error_number = error_number()
				,@error_message = 'UpTranlog: ' + error_message()
				return @error_number
		end catch
		
		if (@allow_update = 0)
		begin
			update Attendance_Status set Allow_Update = 1 where Status_id = @cur_status_id
		end

		begin try
			update Attendance
			set Status_ID = @status_id
			where Attendance_ID = @attendance_id
		end try
		begin catch
			select 
				 @error_number = error_number()
				,@error_message = 'UpAttendance: ' + error_message()
			return @error_number
		end catch

		if (@allow_update = 0)
		begin
			update Attendance_Status set Allow_Update = 0 where Status_id = @cur_status_id
		end

	commit tran trn
	
	if ((@billing_module  = 2) and (@status_id = 1))
	begin
		exec sp_extract_nhis_claim @attendance_id
	end
		
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_billing_modules_view =====
CREATE proc sp_billing_modules_view
as
begin
	select 
		 billing_module_id = bm.billing_module_id
		,Description = bm.Name
	from Billing_Modules bm
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_branches_list =====

create proc sp_branches_list
(@option_id tinyint = 0)
as
begin
	if (@option_id = 0)
	begin
		select
			 branch_id	= convert(int, 0)
			,name		= convert(varchar(100), '< All Branches >')
		union all
		select
			 branch_id
			,name 
		from facility_branches
	end

	if (@option_id = 1)
	begin
		select
			 branch_id
			,name 
		from facility_branches
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CardUpdate =====

create proc sp_CardUpdate
(@PatientID int, @Successful bit out, @Message sysname out)
as
begin
	select @Successful = 1, @Message = 'Successful'

	begin try
		update Patients set PrintCard = 0 where PrintCard = 1
		update Patients set PrintCard = 1 where Patient_ID = @PatientID
	end try
	begin catch
		select @Successful = 0, @Message = error_message()
		return -1
	end catch

	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashCollectionsFinancialView =====
CREATE proc sp_CashCollectionsFinancialView
(@BeginTime datetime
,@EndTime datetime)
as
begin
	declare @ID int , @Description nvarchar(2000), @Counter int
	declare @Space nvarchar(256) = char(9)+char(9)+char(9)+char(9)+char(9)+char(9)+char(9)
	declare @Groups table(GroupID smallint primary key, Description sysname not null)
	
	declare @Display table  (ID			int identity primary key
							,Description nvarchar(2000) not null
							,Debit		decimal(20,6) null
							,Credit		decimal(20,6) null
							,Balance	decimal(20,6) null
							,OptionID	smallint null
							,DataID		int null)

	
	declare @data table (ID			bigint identity primary key
						,GroupID	smallint	  not null
						,CategoryID	smallint	  not null
						,Debits		decimal(20,6) not null
						,Credits	decimal(20,6) not null
						,Balance	decimal(20,6) not null)
						
	insert @data(GroupID,CategoryID,Debits,Credits,Balance)
	select
		 GroupID		= f.GroupID
		,CategoryID		= p.FinancialCategoryID
		,Debits			= sum(p.Debit)
		,Credits		= sum(p.Credit)
		,Balance		= sum(p.Credit - p.Debit)
	from CashPostingTable p, FinancialCategoryTable f
	where p.FinancialCategoryID = f.CategoryID
	and p.ReceiptID is not null
	and PostingTime between @BeginTime and @EndTime
	group by f.GroupID,p.FinancialCategoryID                                                                                                           

	insert @Groups(GroupID,Description)
	select 
		GroupID
	   ,Description 
	from FinancialGroupTable 
	where GroupID in(select distinct GroupID from  @data)

	select @Counter = count(1) from @Groups
	
	while @Counter > 0
	begin
		select top 1
			@ID = GroupID, @Description = Description
		from @Groups
		
		if((select count(1) from @Display) != 0 )
		begin
			insert @Display(Description) values('')
		end
		
		insert @Display(Description, OptionID,DataID) values (@Description,5,@ID)
		
		insert @Display(Description,Debit,Credit,Balance, OptionID, DataID)
		select
			 Description = '     ' +c.Description
			,Debits  =  sum(d.Debits)
			,Credits = sum(d.Credits)
			,Balance = sum(d.Balance)
			,OptionID = 4
			,DataID = c.CategoryID
		from FinancialCategoryTable c, @data d
		where c.CategoryID = d.CategoryID
		and c.GroupID = @ID
		group by  '     ' + c.Description, c.CategoryID

		insert @Display(Description,Debit,Credit,Balance, OptionID, DataID)
		select
			 Description =  '     ' + '** Sub-Totals **'
			,Debits  =  sum(d.Debits)
			,Credits = sum(d.Credits)
			,Balance = sum(d.Balance)
			,OptionID = 5
			,DataID = @ID
		from  @data d
		where d.GroupID = @ID

		
		delete from @Groups where GroupID = @ID
		
		select @Counter = count(1) from @Groups		
	end


	if((select count(1) from @data) != 0 )
	begin
		if((select count(1) from @Display) != 0 )
		begin
			insert @Display(Description) values('')
		end

		insert @Display(Description,Debit,Credit,Balance,OptionID,DataID)
		select
			 Description =  '*** Grand-Totals ***'
			,Debits  =  sum(d.Debits)
			,Credits = sum(d.Credits)
			,Balance = sum(d.Balance)
			,OptionID = 2
			,DataID = 0
		from  @data d

	end
	
	select
		 Description = d.Description
		,Debit		 = dbo.format#(Debit,'#.##')
		,Credit		 = dbo.format#(Credit,'#.##')
		,Balance	 = dbo.format#(Balance,'#.##')
		,OptionID
		,DataID
	from @Display d
	order by d.ID asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashCollectionsUsersView =====

CREATE proc sp_CashCollectionsUsersView
(@BeginTime datetime
,@EndTime datetime)
as
begin

	declare @data table (ID			bigint identity primary key
						,Cashier	sysname		  not null
						,ReceiptID	bigint		  not null
						,Debits		decimal(20,6) not null
						,Credits	decimal(20,6) not null
						,Balance	decimal(20,6) not null)
						
	insert @data(Cashier,ReceiptID,Debits,Credits,Balance)
	select
		 Cashier		= upper(PostingUser)
		,ReceiptID		= ReceiptID
		,Debits			= sum(Debit)
		,Credits		= sum(Credit)
		,Balance		= sum(Credit - Debit)
	from CashPostingTable
	where ReceiptID is not null
	and PostingTime between @BeginTime and @EndTime
	group by upper(PostingUser), ReceiptID

	declare @Display table
			(Cashier sysname null
			,Trans Sysname null
			,Collections sysname null
			,Refunds sysname null
			,Balance sysname null
			,OptionID smallint null
			,UserID sysname null
			,ID int identity primary key)
			
	insert @Display(Cashier,Trans,Collections,Refunds,Balance,OptionID,UserID)
	select
		 Cashier = Cashier
		,Trans = dbo.format#(Count(1),'#')
		,Collections = dbo.format#(sum(Credits),'#.##')
		,Refunds = dbo.format#(sum(Debits),'#.##')		
		,Balance = dbo.format#(sum(Credits - Debits),'#.##')
		,OptionID = 0
		,UserID = Cashier
	from @data
	group by Cashier
	
	insert @Display(Cashier) values('')
	
	insert @Display(Cashier,Trans,Collections,Refunds,Balance,OptionID,UserID)
	select
		 Cashier = 'TOTALS ***'
		,Trans = dbo.format#(Count(1),'#')
		,Collections = dbo.format#(sum(Credits),'#.##')
		,Refunds = dbo.format#(sum(Debits),'#.##')		
		,Balance = dbo.format#(sum(Credits - Debits),'#.##')
		,OptionID = 2
		,UserID = '<All>'
	from @data

	select
		 Cashier
		,Trans
		,Collections
		,Refunds
		,Balance
		,OptionID
		,UserID
	from @Display
	order by ID
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashCollectionsView =====
CREATE proc sp_CashCollectionsView
(
	 @OptionID		tinyint		= 0
	,@BeginTime		datetime
	,@EndTime		datetime
	,@User			sysname		= null
	,@ID			bigint		= 0
)
as

begin

	 declare  @Data table(ID			int identity primary key
						  ,ReceiptID	bigint not null
						  ,Narration	nvarchar(4000) not null
						  ,Debit		decimal(20,6) not null default(0)
						  ,Credit		decimal(20,6) not null default(0)
						  ,Balance		decimal(20,6) not null default(0)
						  ,AttendanceID bigint null
						  ,PatientID	int		null
						  ,PostingDate	date null
						  ,PostingTime	datetime null
						  ,PostingUser	sysname null
						  ,FolderNo		nvarchar(32) null
						  ,Patient	    nvarchar(256) null)


	if (@OptionID = 0)		---- Cashier Receipts
	begin
		insert  @Data(ReceiptID
					  ,Narration
					  ,Debit
					  ,Credit
					  ,AttendanceID
					  ,PatientID
					  ,PostingDate
					  ,PostingTime
					  ,PostingUser)
		select
			   ReceiptID
			  ,Narration
			  ,Debit
			  ,Credit
			  ,AttendanceID
			  ,PatientID
			  ,PostingDate
			  ,PostingTime
			  ,PostingUser
		from CashPostingTable c
		where ReceiptID is not null
		and PostingTime between @BeginTime and @EndTime
		and PostingUser = @user	 
		order by PostingTime
	end

	if (@OptionID = 1)		---- Singe receipt
	begin
		insert  @Data(ReceiptID
					  ,Narration
					  ,Debit
					  ,Credit
					  ,AttendanceID
					  ,PatientID
					  ,PostingDate
					  ,PostingTime
					  ,PostingUser)
		select
			   ReceiptID
			  ,Narration
			  ,Debit
			  ,Credit
			  ,AttendanceID
			  ,PatientID
			  ,PostingDate
			  ,PostingTime
			  ,PostingUser
		from CashPostingTable
		where ReceiptID is not null
		and ReceiptID = @ID
		order by PostingTime
	end

	if (@OptionID = 2)		---- Date range Receipts
	begin
		insert  @Data(ReceiptID
					  ,Narration
					  ,Debit
					  ,Credit
					  ,AttendanceID
					  ,PatientID
					  ,PostingDate
					  ,PostingTime
					  ,PostingUser)
			select
				   ReceiptID
				  ,Narration
				  ,Debit
				  ,Credit
				  ,AttendanceID
				  ,PatientID
				  ,PostingDate
				  ,PostingTime
				  ,PostingUser
			from CashPostingTable
			where ReceiptID is not null
			and PostingTime between @BeginTime and @EndTime
			order by PostingTime
	end
	
	if (@OptionID = 3)		---- Attendance ID  Receipts
	begin
		insert  @Data(ReceiptID
					  ,Narration
					  ,Debit
					  ,Credit
					  ,AttendanceID
					  ,PatientID
					  ,PostingDate
					  ,PostingTime
					  ,PostingUser)
			select
				   ReceiptID
				  ,Narration
				  ,Debit
				  ,Credit
				  ,AttendanceID
				  ,PatientID
				  ,PostingDate
				  ,PostingTime
				  ,PostingUser
			from CashPostingTable
			where ReceiptID is not null
			and AttendanceID = @ID
			order by PostingTime
	end	

	if (@OptionID = 4)		---- Financial Category Receipts
	begin
		insert  @Data(ReceiptID
					  ,Narration
					  ,Debit
					  ,Credit
					  ,AttendanceID
					  ,PatientID
					  ,PostingDate
					  ,PostingTime
					  ,PostingUser)
			select
				   ReceiptID
				  ,Narration
				  ,Debit
				  ,Credit
				  ,AttendanceID
				  ,PatientID
				  ,PostingDate
				  ,PostingTime
				  ,PostingUser
			from CashPostingTable
			where ReceiptID is not null
			and PostingTime between @BeginTime and @EndTime
			and FinancialCategoryID  = @ID
			order by PostingTime
	end

	if (@OptionID = 5)		---- Financial Group
	begin
		insert  @Data(ReceiptID
					  ,Narration
					  ,Debit
					  ,Credit
					  ,AttendanceID
					  ,PatientID
					  ,PostingDate
					  ,PostingTime
					  ,PostingUser)
			select
				   p.ReceiptID
				  ,p.Narration
				  ,p.Debit
				  ,p.Credit
				  ,p.AttendanceID
				  ,p.PatientID
				  ,p.PostingDate
				  ,p.PostingTime
				  ,p.PostingUser
			from CashPostingTable p, FinancialCategoryTable c
			where p.FinancialCategoryID = c.CategoryID
			and p.ReceiptID is not null
			and p.PostingTime between @BeginTime and @EndTime
			and c.GroupID  = @ID
			order by PostingTime
	end


	/* Update Patient Details */
	update d set
		 d.FolderNo = p.Folder_No
		,d.Patient = p.First_Name +  isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name
	from @Data d, Patients p
	where d.PatientID = p.Patient_ID

	/* update running balances */
	update d set
		d.Balance = (select sum(Credit - Debit) from @Data where ID <= d.ID)
	from @Data d

	select 
		 ID				= d.ID
		,ReceiptID		= d.ReceiptID
		,PostingDate	= dbo.format$(d.PostingDate,'dd-MMM-yy')
		,PostingTime	= dbo.format$(d.PostingTime, 'hh:mm tt')
		,PostingUser	= dbo.ProperCase(d.PostingUser)
		,Narration		= d.Narration
		,Debit			= dbo.format#(d.Debit,'#.##')
		,Credit			= dbo.format#(d.Credit,'#.##')
		,Balance		= dbo.format#(d.Balance,'#.##')
		,AttendanceID	= d.AttendanceID
		,FolderNo		= d.FolderNo
		,Patient		= d.Patient
	from @Data d
	order by ID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingAttendancePickAll =====
create proc sp_CashPostingAttendancePickAll
(@AttendanceID	bigint
,@Pick			bit		= 0
,@ErrorNumber	int		= 0  out
,@ErrorMessage	sysname = '' out)
as
begin
	declare @AllowUpdate char(1)
	
	select 
		 @ErrorNumber = 0
		,@ErrorMessage = 'Success'
		
	update CashPostingTable set 
		Pick = @Pick 
	where AttendanceID = @AttendanceID
	and AllowUpdate = 'Y'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingPick =====
create proc sp_CashPostingPick
(@CashPostingID numeric(38)
,@ErrorNumber int = 0 out
,@ErrorMessage sysname = '' out)
as
begin
	declare @AllowUpdate char(1), @Pick bit
	
	select 
		 @AllowUpdate = AllowUpdate
		,@Pick = ~Pick 
		,@ErrorNumber = 0
		,@ErrorMessage = 'Success'
	from CashPostingTable where CashPostingID = @CashPostingID
	
	if (@AllowUpdate = 'N')
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'Cannot Pick Item'
		return -1
	end
	
	update CashPostingTable set Pick = @Pick where CashPostingID = @CashPostingID
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingsByAttendanceSummary =====
CREATE proc sp_CashPostingsByAttendanceSummary
(@AttendanceID bigint)
as
begin
	declare
		 @Counter		int = 1
		,@CategoryID	smallint
		,@AmountDue		decimal(20,6)
		,@RefundDue		decimal(20,6)
		,@pAmountDue	decimal(20,6)
		,@pRefundDue	decimal(20,6)
		
	declare @Postings table
		(CashPostingID	numeric(38) not null primary key
		,AmountCharged	decimal(20,6)
		,AmountPaid		decimal(20,6)
		,AmountDue		decimal(20,6)
		,RefundDue		decimal(20,6)
		,Pick			bit)
		
	declare @Summary table
		(ID				int identity primary key
		,AmountCharged	decimal(20,6)
		,AmountPaid		decimal(20,6)
		,AmountDue		decimal(20,6)
		,RefundDue		decimal(20,6)
		,pAmountDue		decimal(20,6)
		,pRefundDue		decimal(20,6) )

	insert @Postings(CashPostingID,AmountCharged,AmountPaid,AmountDue,RefundDue,Pick)
	select
		 CashPostingID	= c.CashPostingID
		,AmountCharged	= c.AmountCharged
		,AmountPaid		= c.AmountPaid
		,AmountDue		= c.AmountDue
		,RefundDue		= c.RefundDue
		,Pick			= c.Pick
	from CashPostingTable c
	where c.AttendanceID = @AttendanceID
	and c.ParentID is null

	select 
		 @pAmountDue = isnull(sum(AmountDue),0)
		,@pRefundDue = isnull(sum(RefundDue),0)
	from @Postings where Pick = 1

	insert @Summary(AmountCharged,AmountPaid,AmountDue,RefundDue,pAmountDue,pRefundDue)
	select
		 AmountCharged = sum(AmountCharged)
		,AmountPaid    = sum(AmountPaid)
		,AmountDue     = sum(AmountDue)
		,RefundDue     = sum(RefundDue)
		,pAmountDue	   = @pAmountDue
		,pRefundDue	   = @pRefundDue
	from @Postings
	
	select
		 AmountCharged = dbo.format#(AmountCharged,'¢ #.##')
		,AmountPaid = dbo.format#(AmountPaid,'¢ #.##')		
		,AmountDue = dbo.format#(AmountDue,'¢ #.##')
		,RefundDue = dbo.format#(RefundDue ,'¢ #.##')
		,Variance = dbo.format#(RefundDue - AmountDue,'¢ #.##')
		,SlAmountDue = dbo.format#(pAmountDue,'¢ #.##')
		,SlRefundDue = dbo.format#(pRefundDue,'¢ #.##')
		,SlVariance = dbo.format#((AmountDue - RefundDue) - (pAmountDue - pRefundDue),'¢ #.##')
	from @Summary
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingsByAttendanceView =====
CREATE proc [dbo].[sp_CashPostingsByAttendanceView]
(@AttendanceID bigint, @Criteria tinyint = 0, @Filter sysname = '')
as
begin
	declare
		 @Counter		int = 1
		,@CategoryID	smallint
		,@Balance		decimal(20,6), @Debit decimal(20,6), @Credit decimal(20,6)
		,@Selected		decimal(20,6), @SelectedBalance decimal(20,6)
		,@Space			nvarchar(256) = char(9)+char(9)+char(9)+char(9)+char(9)+char(9)+char(9)
	
	declare @Categories table
		(CategoryID		smallint	not null primary key
		,Description	sysname		not null unique
		,SortOrder		smallint	not null
		,Done			bit			not null default(0))

	declare @Balances table
		(ID int identity primary key
		,PostingID numeric(38))
		
	declare @Postings table
		(ID int identity primary key
		,PostingID numeric(38) null
		,Narration nvarchar(3000) null
		,Debit decimal(20,6)
		,Credit decimal(20,6)
		,Balance decimal(20,6)
		,AmountDue decimal(20,6)
		,RefundDue decimal(20,6)
		,Pick bit null
		,Allow char(1) not null default('N')
		,Date sysname null
		,Time sysname null
		,Poster sysname null
		,ParentID numeric(38) null
		,CategoryID smallint null
		,ReceiptID	bigint null)

	declare @Display table
		(ID			int identity primary key
		,Date		sysname null
		,Narration	nvarchar(3000) null
		,Charges	sysname null
		,Payment	sysname null
		,Balance	sysname null
		,AmountDue	sysname null
		,RefundDue	sysname null
		,Allow		char(1) not null default('N')
		,Pick		bit not null default(0)
		,PostingID	numeric(38) null
		,Time		sysname null
		,Poster		sysname null)

	insert @Categories(CategoryID,Description,SortOrder)
	select CategoryID, Description,SortOrder from FinancialCategoryTable
	where CategoryID in (select FinancialCategoryID from CashPostingTable where AttendanceID = @AttendanceID)

	insert @Postings(PostingID,Narration,Debit,Credit,Balance
	,Pick,Date,Time,Poster,CategoryID, ParentID,Allow,AmountDue,RefundDue, ReceiptID)
	select
		 PostingID	= CashPostingID
		,Narration
		,Debit		= c.AmountCharged
		,Credit		= c.AmountPaid
		,Balance	= c.AmountDue
		,Pick
		,Date = dbo.format$(PostingDate,'dd-MMM-yy')
		,Time = dbo.format$(PostingTime,'hh:mm tt')
		,Poster = PostingUser
		,CategoryID = c.FinancialCategoryID
		,ParentID = c.PatientID
		,Allow  = AllowUpdate
		,AmountDue = c.AmountDue
		,RefundDue	= c.RefundDue
		,ReceiptID = c.ReceiptID
	from CashPostingTable c
	where c.AttendanceID = @AttendanceID
		
	insert @Balances(PostingID)
	select PostingID = ParentID
	from  @Postings where isnull(ParentID,0) in (select PostingID from @Postings)

	delete from @Postings where PostingID in (select PostingID from @Balances)

	select 
		 @Balance = sum(Balance)
		,@Debit = sum(Debit)
		,@Credit = sum(Credit)
	from @Postings
	
	select @Selected = isnull(sum(Balance),0) from @Postings where Pick = 1
	select @SelectedBalance = @Balance - @Selected
	
	while @Counter != 0
	begin
		select top 1 @CategoryID = CategoryID from @Categories where Done = 0 order by SortOrder asc
		
		if ((select count(1) from @Display) > 0)
		begin
			insert @Display(Narration) values ('')
		end
	
		insert @Display(Narration)
		select '*** ' + upper(Description) + ' ***' from @Categories where CategoryID = @CategoryID
	
		insert @Display(PostingID,Narration,Charges,Payment
		,Balance,Pick,Date,Time,Poster,Allow,AmountDue, RefundDue)
		select
			 PostingID
			,Narration  = @Space + Narration
			,Debit		= dbo.format#(Debit,'#.##')
			,Credit		= dbo.format2#(Credit,'#.##')
			,Balance	= dbo.format2#(Balance,'#.##')
			,Pick
			,Date		= dbo.format$(Date,'dd-MMM-yy')
			,Time		= dbo.format$(Time,'hh:mm tt')
			,Poster
			,Allow
			,AmountDue		= dbo.format2#(AmountDue,'#.##')
			,RefundDue		= dbo.format2#(RefundDue,'#.##')
		from @Postings
		where  CategoryID = @CategoryID
		--and ReceiptID is null
		order by Date desc, Time desc
		
		insert @Display(Narration,Charges,Payment,Balance,AmountDue,RefundDue)
		select
			 Narration = '*** ' + upper(c.Description) + ' TOTAL ***'
			,Debit = dbo.format2#(sum(Debit),'#.##')
			,Credit = dbo.format2#(sum(Credit),'#.##')
			,Balance = dbo.format2#(sum(Balance),'#.##')	
			,AmountDue = dbo.format2#(sum(AmountDue),'#.##')
			,RefundDue = dbo.format2#(sum(RefundDue),'#.##')
		from @Postings p, @Categories c
		where p.CategoryID = c.CategoryID
		and c.CategoryID = @CategoryID
		group by c.Description
		
		update @Categories set Done = 1 where CategoryID = @CategoryID
		
		select @Counter = count(1) from @Categories where Done = 0

	end
	
	insert @Display(Narration) values ('')
	insert @Display(Narration) values ('*** BILL SUMMARY ***')	
	insert @Display(Narration,Charges,Payment,Balance,AmountDue,RefundDue)
	select
		 Narration = @Space  + upper(c.Description)
		,Debit = dbo.format2#(sum(Debit),'#.##')
		,Credit = dbo.format2#(sum(Credit),'#.##')
		,Balance = dbo.format2#(sum(Balance),'#.##')
		,AmountDue = dbo.format2#(sum(AmountDue),'#.##')
		,RefundDue = dbo.format2#(sum(RefundDue),'#.##')		
	from @Postings p, @Categories c
	where p.CategoryID = c.CategoryID
	group by c.Description, c.SortOrder
	order by c.SortOrder

	insert @Display(Narration,Charges,Payment,Balance,AmountDue,RefundDue)
	select
		 Narration = '*** BILL TOTAL ***'
		,Debit = dbo.format2#(sum(Debit),'#.##')
		,Credit = dbo.format2#(sum(Credit),'#.##')
		,Balance = dbo.format2#(sum(Balance),'#.##')
		,AmountDue = dbo.format2#(sum(AmountDue),'#.##')
		,RefundDue = dbo.format2#(sum(RefundDue),'#.##')
	from @Postings p

	select 
		*
	from @Display
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingSessionAdd =====
CREATE proc [dbo].[sp_CashPostingSessionAdd]
	(@AttendanceID	bigint
	,@PostingTypeID smallint
	,@ErrorNumber	int = 0			out
	,@ErrorMessage	sysname = ''	out)
as
begin
	declare @SessionID numeric(38), @Counter int
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	
	select
		@Counter = count(1)
	from CashPostingTable
	where Pick = 1
	
	--739/17  Gifty Quaye
	
	if (@Counter = 0)
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'Pick Items First, No Picked Items Exist !!!'
		return -1
	end
	
	select 
		@Counter = count(1) 
	from CashPostingSessionTable 
	where AttendanceID = @AttendanceID 
	and Posted = 0
	
	--if (@Counter > 0)
	--begin
	--	delete from CashPostingSessionItemTable 
	--	where SessionID in (select SessionID from CashPostingSessionTable where AttendanceID = @AttendanceID and Posted = 0)
		
	--	delete from CashPostingSessionTable where AttendanceID = @AttendanceID and Posted = 0
	--end
	
	insert CashPostingSessionTable(AttendanceID,PostingTypeID) values(@AttendanceID,@PostingTypeID)
	
	select @SessionID = scope_identity()
	
	insert CashPostingSessionItemTable(SessionID,CashPostingID,Narration,AmountDue,RefundDue,AmountPaid,RefundPaid)
	select 
		 SessionID		= @SessionID
		,CashPostingID	= p.CashPostingID
		,Narration		= p.Narration
		,AmountDue		= p.AmountDue
		,RefundDue		= p.RefundDue
		,AmountPaid		= p.AmountDue
		,RefundPaid		= p.RefundDue
	from CashPostingTable p
	where AttendanceID = @AttendanceID
	and Pick =  1
end



GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingSessionItemPay =====
CREATE proc sp_CashPostingSessionItemPay
	(@Narration		nvarchar(3000)
	,@Amount		decimal(20,6)
	,@PaymentType	smallint
	,@EnumValue		numeric(38)
	,@ErrorNumber	int			= 0 out
	,@ErrorMessage	sysname		= 'Success' out)
as
begin
	declare 
		 @AmountPaid decimal(20,6)	= null
		,@RefundPaid decimal(20,6)	= null

	if (@PaymentType = 1)
	begin
		set @AmountPaid = @Amount
	end

	if (@PaymentType = -1)
	begin
		set @RefundPaid = @Amount
	end	


	select
		 @Narration = isnull(@Narration,Narration)
		,@AmountPaid = isnull(@AmountPaid,AmountPaid)
		,@RefundPaid = isnull(@RefundPaid, RefundPaid)
		,@ErrorNumber = 0
		,@ErrorMessage = 'Success'
	from CashPostingSessionItemTable
	where EnumValue = @EnumValue

	begin try
		update CashPostingSessionItemTable set
			 Narration   = @Narration
			,RefundPaid  = @RefundPaid
			,AmountPaid	 = @AmountPaid
			,PostingDate = getdate()
			,PostingUser = system_user
			,PostingTime = getdate()
		where EnumValue  = @EnumValue	
	end try
	begin catch
		select @ErrorNumber = -1, @ErrorMessage = error_message()
		return -1
	end catch
	
	return 0

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingSessionItemsView =====
CREATE proc sp_CashPostingSessionItemsView
(
 @AttendanceID bigint
,@Search nvarchar(256) = ''
)
as
begin
	declare @SessionID numeric(38)
	
	select top 1
		@SessionID = SessionID
	from CashPostingSessionTable
	where AttendanceID = @AttendanceID
	and Posted = 0
	order by SessionID desc
	
	select
		 Narration = s.Narration
		,AmountDue = dbo.format#(s.AmountDue,'#.##')
		,RefundDue = dbo.format#(s.RefundDue ,'#.##')
		,AmountPaid = dbo.format#(s.AmountPaid,'#.##')
		,RefundPaid = dbo.format#(s.RefundPaid,'#.##')
		,Balance = dbo.format#(s.Balance,'#.##')
		,EnumValue = s.EnumValue
	from CashPostingSessionItemTable s, CashPostingTable p
	where s.CashPostingID = p.CashPostingID
	and s.SessionID = @SessionID
	order by p.FinancialCategoryID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingSessionPost =====
CREATE proc sp_CashPostingSessionPost
(@AttendanceID	bigint
,@ReceiptID		bigint		out
,@ErrorNumber	int		= 0 out
,@ErrorMessage	sysname = '' out)
as
begin
	declare
		 @SessionID numeric(38)
		,@Amount decimal(20,6)
		,@PostingTypeID smallint
	
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	
	select top 1
		 @SessionID = SessionID
		,@PostingTypeID = PostingTypeID
	from CashPostingSessionTable
	where AttendanceID = @AttendanceID
	and Posted = 0
	order by SessionID desc
	
	select
		@Amount = (case when @PostingTypeID = 1 then TotalAmountPaid else TotalRefundPaid end)
	from CashPostingSessionTable
	where SessionID = @SessionID
	
	begin try
		insert  patient_pmt_history
				   ([payment_dt]
				   ,[payment_tm]
				   ,[patient_id]
				   ,[journal_id]
				   ,[amt]
				   ,[add_description]
				   ,[description]
				   ,[attendance_id]
				   ,[charge_code]
				   ,[entity_category_id]
				   ,[entity_group_id]
				   ,[entity_id]
				   ,[list_id]
				   ,[FinancialCategoryID]
				   ,[ItemGuid]
				   ,[SessionID])
				   
			 select
					 [payment_dt] = getdate()
					,[payment_tm] = getdate() 
					,[patient_id] = a.Patient_ID
					,[journal_id] = case when @PostingTypeID = 1 then  100 else 101 end
					,[amt] = @Amount
					,[add_description] = 0
					,[description] = case when @PostingTypeID = 1 then 'Payment Of Cost Of Attendance' else 'Refund of Cost Of Attendance' end
					,[attendance_id] = a.Attendance_ID
					,[charge_code]	= 10 
					,[entity_category_id] = 0
					,[entity_group_id] = 0
					,[entity_id] = 0
					,[list_id] = 0
					,[FinancialCategoryID] = 6
					,[ItemGuid] = newid()
					,SessionID = @SessionID
			from attendance a
			where a.Attendance_ID = @AttendanceID
									
			set @ReceiptID	= scope_identity()		
			update CashPostingSessionTable set ReceiptID = @ReceiptID where SessionID = @SessionID


				insert patient_pmt_history_details(receipt_id,trans_dt,description,amt,FinancialCategoryID,ItemGuid,CashPostingID)
				select
					 receipt_id		= @ReceiptID
					,trans_dt		= s.PostingDate
					,description	= s.Narration
					,amt			= (case when @PostingTypeID = 1 then s.AmountPaid else s.RefundPaid end)
					,FinancialCategoryID = c.FinancialCategoryID
					,ItemGuid		= c.ItemGuid
					,CashPostingID	= c.CashPostingID
				from CashPostingSessionItemTable s, CashPostingTable c
				where s.CashPostingID = c.CashPostingID
				and s.SessionID = @SessionID

				insert CashPostingTable
				(PostingDate
				,PostingTime
				,PostingUser
				,BranchID
				,ItemGuid
				,FinancialCategoryID
				,Narration 
				,Debit
				,Credit
				,AttendanceID
				,ParentID
				,CardID
				,BillingModuleID
				,ReceiptID
				,PatientID
				,Balance)
			select
				 PostingDate		= getdate()
				,PostingTime		= getdate()
				,PostingUser		= system_user
				,BranchID			= c.BranchID
				,ItemGuid			= c.ItemGuid
				,FinancialCategoryID = c.FinancialCategoryID
				,Narration			 = c.Narration
				,Debit				 = case when @PostingTypeID = -1 then s.RefundPaid else 0 end
				,Credit				 = case when @PostingTypeID = 1 then s.AmountPaid else 0 end
				,AttendanceID		= c.AttendanceID
				,ParentID			= c.CashPostingID
				,CardID				= c.CardID
				,BillingModuleID	= c.BillingModuleID
				,ReceiptID			= @ReceiptID
				,PatientID			= c.PatientID
				,Balance			= s.Balance
			from CashPostingTable c, CashPostingSessionItemTable s
			where c.CashPostingID = s.CashPostingID
			and s.SessionID = @SessionID
			
			------------------------------------------- Update Post & Pick ---------------------------------------
			update c set
				c.Pick = 0
			from CashPostingTable c, CashPostingSessionItemTable s
			where c.CashPostingID = s.CashPostingID
			and s.SessionID = @SessionID
			and c.Pick = 1
			
			update CashPostingSessionTable set
				Posted = 1
			where SessionID = @SessionID
			
			update CashPostingSessionItemTable set
				Posted = 1
			where SessionID = @SessionID
		end try

	begin catch
			select 
				 @ReceiptID	= 0
				,@ErrorNumber	= -1
				,@ErrorMessage	= error_message()

			return -1
	end catch		
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingSessionUpdateCashReceived =====
create proc sp_CashPostingSessionUpdateCashReceived
(@AttendanceID bigint, @CashReceived decimal(20,6)
,@ErrorNumber int = 0 out, @ErrorMessage sysname ='' out)
as
begin
	declare @SessionID numeric(38)
	
	select top 1
		@SessionID = SessionID
	from CashPostingSessionTable
	where AttendanceID = @AttendanceID
	and Posted = 0
	order by PostingTime desc
	
	select @ErrorNumber = 0, @ErrorMessage = 'Success'

	begin try	
		update CashPostingSessionTable set
			CashReceived = @CashReceived
		where SessionID = @SessionID
	end try
	begin catch
		select @ErrorNumber = -1, @ErrorMessage = error_message()
		return -1
	end catch
	 return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingSessionView =====
CREATE proc sp_CashPostingSessionView
(
 @AttendanceID bigint
)
as
begin
	declare @SessionID numeric(38)
	
	select top 1
		@SessionID = SessionID
	from CashPostingSessionTable
	where AttendanceID = @AttendanceID
	and Posted = 0
	order by PostingTime desc
	
	select 
		 TotalAmountDue = dbo.format#(s.TotalAmountDue,'#.##')
		,TotalRefundDue = dbo.format#(s.TotalRefundDue ,'#.##')
		,TotalAmountPaid = dbo.format#(s.TotalAmountPaid ,'#.##')
		,TotalRefundPaid = dbo.format#(s.TotalRefundPaid ,'#.##')
		,TotalBalance = dbo.format#(s.TotalBalance,'#.##')
		,CashReceived = dbo.format#(s.CashReceived,'#.##')
		,ChangeGivenOut = dbo.format#(s.CashChanged,'#.##')
	from CashPostingSessionTable s
	where s.SessionID = @SessionID
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingWriteOffPost =====
CREATE proc sp_CashPostingWriteOffPost
(
	 @CashPostingID		numeric(38)
	,@WriteOffAmount	decimal(20,6)
	,@ErrorNumber		int		= 0		out
	,@ErrorMessage		sysname = ''	out
)
as
begin
	declare @HasPermit bit = 0
	select @ErrorNumber = 0, @ErrorMessage = 'Success', @HasPermit = dbo.FnHasPermit('Write-Off Charge','Update')

	if(@HasPermit = 0)
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'You Dont have Permission to Write-Off Charge'
		return -1
	end
	
	begin try
		
		insert CashPostingTable
			(PostingDate
			,PostingTime
			,PostingUser
			,BranchID
			,ItemGuid
			,FinancialCategoryID
			,Narration 
			,Debit
			,Credit
			,AttendanceID
			,ParentID
			,CardID
			,BillingModuleID
			,ReceiptID
			,PatientID
			,Balance
			,IsWriteOff)
		select
			 PostingDate		= getdate()
			,PostingTime		= getdate()
			,PostingUser		= system_user
			,BranchID			= c.BranchID
			,ItemGuid			= c.ItemGuid
			,FinancialCategoryID = c.FinancialCategoryID
			,Narration			 = 'Write-Off/' + c.Narration
			,Debit				 = 0
			,Credit				 = @WriteOffAmount
			,AttendanceID		= c.AttendanceID
			,ParentID			= c.CashPostingID
			,CardID				= c.CardID
			,BillingModuleID	= c.BillingModuleID
			,ReceiptID			= null
			,PatientID			= c.PatientID
			,Balance			= 0
			,IsWriteOff			= 1
		from CashPostingTable c
		where c.CashPostingID = @CashPostingID
	end try
	begin catch
		select @ErrorNumber = -1, @ErrorMessage = error_message()
	end catch
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CashPostingWriteOffView =====
CREATE proc sp_CashPostingWriteOffView
(@CashPostingID		numeric(38))
as
begin
	select
		 CashPostingID
		,Narration		= 'WRITE OFF - ' + upper(Narration) + ' CHARGE'
		,AmountDue		= dbo.format#(AmountCharged,'#.##')
		,AmountWriteOff = dbo.format#(AmountCharged,'#.##')
	from CashPostingTable
	where CashPostingID = @CashPostingID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_CHANGE_CREATE_BY_DATA_TYPE =====
CREATE PROC SP_CHANGE_CREATE_BY_DATA_TYPE
AS
	DECLARE @TABLE_NAME SYSNAME, @SQL VARCHAR(500), @ERROR_MSG VARCHAR(500)

	DECLARE CSR CURSOR FOR
		SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES
		WHERE TABLE_TYPE IN ('BASE TABLE')

	OPEN CSR
	FETCH NEXT FROM CSR INTO @TABLE_NAME
	WHILE @@FETCH_STATUS = 0
	BEGIN
		IF (DBO.Column_Exist(@TABLE_NAME, 'CREATE_BY') = 1)
		BEGIN
			SELECT @SQL = 'ALTER TABLE ' +  @TABLE_NAME + ' ALTER COLUMN CREATE_BY SYSNAME'
			EXEC (@SQL)
			
			IF (@@ERROR <> 0)
			BEGIN
				INSERT INTO RESULTS(TABLE_NAME, RESULT) VALUES(@TABLE_NAME, ERROR_MESSAGE())
			END
		END
		
		FETCH NEXT FROM CSR INTO @TABLE_NAME
	END
	CLOSE CSR
	DEALLOCATE CSR
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ChangeBed =====

create proc sp_ChangeBed
(@OldBedID int, @NewBedID int,  @ErrorNumber int out, @ErrorMessage sysname out)
as
begin
	declare	@AttendanceID bigint, @Occupied bit = 0
	
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	
	select @Occupied = Occupied from WardBedsTable where BedID = @OldBedID
	
	if(@Occupied = 0)
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'Bed is Empty, Occupy Bed First !!'
		return -1
	end
	
	select @Occupied = Occupied from WardBedsTable where BedID = @NewBedID
	
	if(@Occupied = 1)
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'New Bed Occupied, Empty First !!'
		return -1
	end
	
	select @AttendanceID = AttendanceID from WardBedsTable where BedID = @OldBedID
	
	exec sp_EmptyBed @OldBedID,@ErrorNumber out, @ErrorMessage out

	if(@ErrorNumber != 0)
	begin
		return -1
	end
	
	exec sp_AssignBed @NewBedID, @AttendanceID, @ErrorNumber out, @ErrorMessage out

	if(@ErrorNumber != 0)
	begin
		return -1
	end
		
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CheckNHISCardClaimExist =====
create proc sp_CheckNHISCardClaimExist
	 @PatientID		int
	,@CardExist		bit out
	,@ClaimExist	bit out
as
begin
	select 
		@CardExist = convert(bit,count(1))
	from Patient_Cards 
	where Patient_ID = @PatientID 
	and Payment_Mode_ID = 2

	select 
		@ClaimExist = convert(bit,count(1))
	from Attendance
	where Patient_ID = @PatientID
	and Billing_Module_ID = 2
	and Status_ID = 2
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_creatediagram =====

	CREATE PROCEDURE dbo.sp_creatediagram
	(
		@diagramname 	sysname,
		@owner_id		int	= null, 	
		@version 		int,
		@definition 	varbinary(max)
	)
	WITH EXECUTE AS 'dbo'
	AS
	BEGIN
		set nocount on
	
		declare @theId int
		declare @retval int
		declare @IsDbo	int
		declare @userName sysname
		if(@version is null or @diagramname is null)
		begin
			RAISERROR (N'E_INVALIDARG', 16, 1);
			return -1
		end
	
		execute as caller;
		select @theId = DATABASE_PRINCIPAL_ID(); 
		select @IsDbo = IS_MEMBER(N'db_owner');
		revert; 
		
		if @owner_id is null
		begin
			select @owner_id = @theId;
		end
		else
		begin
			if @theId <> @owner_id
			begin
				if @IsDbo = 0
				begin
					RAISERROR (N'E_INVALIDARG', 16, 1);
					return -1
				end
				select @theId = @owner_id
			end
		end
		-- next 2 line only for test, will be removed after define name unique
		if EXISTS(select diagram_id from dbo.sysdiagrams where principal_id = @theId and name = @diagramname)
		begin
			RAISERROR ('The name is already used.', 16, 1);
			return -2
		end
	
		insert into dbo.sysdiagrams(name, principal_id , version, definition)
				VALUES(@diagramname, @theId, @version, @definition) ;
		
		select @retval = @@IDENTITY 
		return @retval
	END
	
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_CurrentViewList =====
create proc sp_CurrentViewList
as
begin
	select
		 ActiveID
		,Description
	from CurrentViewTable
	order by ActiveID desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_Date_List =====
Create Proc SP_Date_List
as
declare @date_from datetime, @date_to datetime
set @date_from = '2013-07-05'
set @date_to = '2013-10-05'
;with dates as(
    select @date_from as dt
    union all
    select DATEADD(d,7,dt) from dates where dt<@date_to
)

select 
	Date = DBO.Format_DateTime(DT,'ddd  dd-MMM-yyyy')
 from dates 
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_DELETE_ATTENDANCE_DIAGNOSIS =====

CREATE PROC SP_DELETE_ATTENDANCE_DIAGNOSIS
(@ATTENDANCE_DIAGNOSIS_ID BIGINT)
AS
BEGIN
DELETE FROM Attendance_Diagnosis
WHERE ID = @ATTENDANCE_DIAGNOSIS_ID
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_delete_attendance_image =====


create proc sp_delete_attendance_image
(@image_id bigint, @error_number int = 0, @error_message sysname =  null)
as
begin
	select @error_number = 0, @error_message = ''
	begin try
		delete from  Attendance_Images
		where Photo_ID = @image_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch
	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_DELETE_ATTENDANCE_SERVICE =====
CREATE PROC SP_DELETE_ATTENDANCE_SERVICE
(@ATTENDANCE_SERVICE_ID BIGINT)
AS
BEGIN
DELETE FROM Attendance_Service WHERE Attendance_Service_ID = @ATTENDANCE_SERVICE_ID
END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_DELETE_ATTENDANCE_VISIT =====
CREATE PROC SP_DELETE_ATTENDANCE_VISIT
(@VISIT_ID BIGINT)
AS
BEGIN
	DELETE FROM Attendance_Visits
	WHERE Visit_ID = @VISIT_ID
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_DELETE_INVOICE_ITEM =====
CREATE PROC SP_DELETE_INVOICE_ITEM
(@INVOICE_ITEM_ID BIGINT)
AS
BEGIN
DELETE FROM Invoice_Items WHERE Invoice_Item_ID = @INVOICE_ITEM_ID
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_DELETE_ITEM_TRAN_DETAIL =====

CREATE PROC SP_DELETE_ITEM_TRAN_DETAIL
(@DETAIL_LOG_ID BIGINT)
AS
BEGIN
	IF EXISTS(SELECT 1 FROM Item_Tran_Details WHERE Detail_Log_ID = @DETAIL_LOG_ID)
	BEGIN
		DELETE FROM Item_Tran_Details WHERE Detail_Log_ID = @DETAIL_LOG_ID
	END
	
	IF EXISTS(SELECT 1 FROM Item_Tran_Details_2 WHERE Detail_Log_ID = @DETAIL_LOG_ID)
	BEGIN
		DELETE FROM Item_Tran_Details_2 WHERE Detail_Log_ID = @DETAIL_LOG_ID
	END
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_delete_request_detail =====
create proc sp_delete_request_detail
(@detail_id int)
as
begin
delete from request_details where id = @detail_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_DELETE_ROLE_MEMBER =====
CREATE PROC [dbo].[SP_DELETE_ROLE_MEMBER]
(@ROLE_NAME SYSNAME, @MEMBER_NAME SYSNAME)
AS
EXEC sp_droprolemember @ROLE_NAME, @MEMBER_NAME
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_DELETE_USER_MENU =====
CREATE PROC SP_DELETE_USER_MENU
(@USER_NAME SYSNAME, @MENU_ID SMALLINT)
AS
BEGIN

DELETE FROM App_Menu_Users
WHERE Menu_ID = @MENU_ID
AND Name = @USER_NAME

END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_DELETE_VITAL_EPISODE =====
CREATE PROC SP_DELETE_VITAL_EPISODE
(@EPISODE_ID BIGINT)
AS
BEGIN
	DELETE FROM Attendance_Vital_Episode 
	WHERE Episode_ID = @EPISODE_ID
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_DELETE_VITAL_EPISODE_DETAIL =====

CREATE PROC SP_DELETE_VITAL_EPISODE_DETAIL
(@DETAIL_ID BIGINT)
AS
BEGIN
DELETE FROM Attendance_Vital_Details 
WHERE Detail_ID = @DETAIL_ID
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_DeleteWardBed =====
create proc sp_DeleteWardBed
(@BedID int, @ErrorNumber int out, @ErrorMessage sysname out)
as
begin
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	begin try
		delete WardBedsTable where BedID = @BedID
	end try
	begin catch
		select @ErrorNumber = error_number(), @ErrorMessage = error_message()
		return -1
	end catch
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Diagnosis =====
create proc sp_Diagnosis
(
	 @Method			sysname			= ''
	,@Filter			nvarchar(200)	= ''
	,@SortOrder			nvarchar(50)	= 'Alphabetic'
	,@Code				varchar(20)		=  null
	,@Diagnosis			varchar(200)	=  null
	,@Active			bit				=  null
	,@MorbidityID		int				=  null
	,@ServiceID			int				=  null
	,@DiagnosisID		int				=  null out 
	,@Success			bit				=  0	out
	,@Message			sysname			=  ''	out
)
as
begin
	select @Success = 1, @Message = 'Success'

		if(@Method = 'Get.Diagnosis.List')
		begin
			if(@SortOrder = 'Alphabetic')
			begin
				select TOP 200
					  NB = row_number() over(order by d.name)
					 ,GDRG = s.Code
					 ,Diagnosis = convert(nvarchar(50), d.Name)
					 ,Morbidity = convert(nvarchar(50),m.Description)
					 ,ICD10 = d.Code
					 ,Active = d.Active
					 ,DiagnosisID = d.Diagnosis_ID
					 ,DateCreated = dbo.FnFormat$(d.DateCreated,'dd-MMM-yyy')
				from Diagnosis_List d, Service_List s, GHSMorbidityHeaderTable m
				where d.Service_ID = s.Service_ID
				and d.MorbidityID = m.MorbidityID
				and d.Diagnosis_ID != 1
				and ((d.Name like '%' + @Filter + '%') or (d.Code = @Filter) or (s.Code like '%' + @Filter + '%'))
				--and d.Active = 1
				order by d.Name
			end 
			if(@SortOrder = 'EntryOrder')
			begin
				select TOP 200
					  NB = row_number() over(order by d.Diagnosis_ID desc)
					 ,GDRG = s.Code
					 ,Diagnosis = convert(nvarchar(50), d.Name)
					 ,Morbidity = convert(nvarchar(50),m.Description)
					 ,ICD10 = d.Code
					 ,Active = d.Active
					 ,DiagnosisID = d.Diagnosis_ID
					 ,DateCreated = dbo.FnFormat$(d.DateCreated,'dd-MMM-yyy')
				from Diagnosis_List d, Service_List s, GHSMorbidityHeaderTable m
				where d.Service_ID = s.Service_ID
				and d.MorbidityID = m.MorbidityID
				and d.Diagnosis_ID != 1
				and ((d.Name like '%' + @Filter + '%') or (d.Code = @Filter) or (s.Code like '%' + @Filter + '%'))
				order by d.Diagnosis_ID desc
			end
		end

		if(@Method = 'Get.Diagnosis')
		begin
			if(@DiagnosisID = 0)
			begin
				select
					 Diagnosis = ''
					,MorbidityID = 95
					,ICD10 = ''
					,ServiceID = 843
					,Active = 1
			end
			else
			begin
				select
					 Diagnosis = Name
					,MorbidityID = d.MorbidityID
					,ICD10 = d.Code
					,ServiceID = d.Service_ID
					,Active = d.Active
				from Diagnosis_List d
				where d.Diagnosis_ID = @DiagnosisID
			end
		end

		if(@Method = 'Post.Diagnosis')
		begin

			if(@DiagnosisID > 0)
			begin
				begin try
					update Diagnosis_List set 
						 Service_ID = @ServiceID
						,Code = @Code
						,Name = @Diagnosis
						,Active = @Active
						,MorbidityID = @MorbidityID
						,DateLastUpdated = getdate()
						,LastUpdatedBy = system_user
					where Diagnosis_ID = @DiagnosisID
				end try
				begin catch
					select @Success = 0, @Message = error_message()
					return -1
				end catch
				return 0
			end

			if(@DiagnosisID = 0)
			begin
				begin try
					insert Diagnosis_List(Group_ID,Service_ID,Code,Name,MorbidityID) values (1,@ServiceID,@Code,@Diagnosis,@MorbidityID)
					set @DiagnosisID = scope_identity()
				end try
				begin catch
					select @Success = 0, @Message = error_message()
					return -1
				end catch
				return 0
			end

		end

		if(@Method = 'Get.Morbidity.List')
		begin
			select
				 MorbidityID
				,Description
			from GHSMorbidityHeaderTable
			where IsDiagnosis = 1
			order by Description
		end

		if(@Method = 'Get.Service.List')
		begin
			select
				 ServiceID = s.Service_ID
				,Description = s.Code + ' - ' + s.Description
			from Service_List s, Service_Category c, Service_Groups g
			where s.Category_ID = c.Category_ID
			and c.Group_ID = g.Group_ID
			and g.Group_ID in (3,4)
			order by s.Code
		end

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_diagnosis_list =====
create proc sp_diagnosis_list
as
begin
	select 
		 diagnosis_id = d.diagnosis_id
		,description = d.name + ' (' + d.code + ' - ' + s.code + ')'
	from diagnosis_list d, service_list s
	where d.service_id = s.service_id
	order by d.Name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_diagnosis_services_view_list =====
CREATE proc sp_diagnosis_services_view_list
as
begin
	select
		 service_id
		,Code			= s.Code
		,Description	= s.Description
		,FullDescription = convert(varchar(30), s.Code + ' - ' + s.Description)
	from Service_List s, Service_Category c
	where s.Category_ID =  c.Category_ID
	and c.Group_ID in (3,4)
	order by Code
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_digitized_domain_templates_add =====
create proc sp_digitized_domain_templates_add
(
	 @photo			image
	,@name			sysname
	,@domain_id		tinyint
	,@template_id	int			= 0		out
	,@error_number	int			= 0		out
	,@error_message	sysname		= null	out
)
as
begin
	select @error_message = 'Successfull', @error_number = 0
	 begin try
		insert into digitized_domain_templates(domain_id,photo,name) values	(@domain_id,@photo,@name)
		set @template_id = scope_identity()
	 end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch
	
	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_digitized_domain_templates_delete =====
create proc sp_digitized_domain_templates_delete
(
	 @template_id	int
	,@error_number	int			= 0		out
	,@error_message	sysname		= null	out
)
as
begin
	select @error_message = 'Successfull', @error_number = 0

	 begin try
		delete from digitized_domain_templates where template_id = @template_id
	 end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch
	
	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_digitized_domain_templates_view =====
CREATE proc sp_digitized_domain_templates_view
(@domain_id tinyint)
as
begin
		select
			 template_id
			,photo
			,name
			,btn = convert(sysname,'  ')
		from digitized_domain_templates
		where domain_id = @domain_id
		and branch_id = dbo.My_Branch_ID()
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Document =====

create proc sp_Document
(
	 @Method			sysname			= null
	,@Search			sysname			= null
	,@DocumentID		numeric(30)		= null
	,@AttendanceID		bigint			= null
	,@DocumentTypeID	int				= null
	,@Image				image			= null
	,@Description		nvarchar(128)	= null
	,@Success			bit				= null out
	,@Message			nvarchar(max)	= null out
)
as
begin
	declare @Count int

	select 
		 @Search  = isnull(@Search,'')
		,@Success = 1
		,@Message = 'Successful !!'

	select 
		 @DocumentID = isnull(@DocumentID, 0)
		,@DocumentTypeID = isnull(@DocumentTypeID,1)
		,@Description = isnull(@Description,'New Document')
 
	if(@Method  = 'List.Document.Types')
	begin
		Select[DocumentTypeID], [Description] From  photo..DocumentTypeTable order by [DocumentTypeID]
	end
 
	if(@Method  = 'Search')
	begin
		select
			 DocumentID	 = d.DocumentID
			,AttendanceID = d.AttendanceID
			,DocumentTypeID = t.[DocumentTypeID]
			,Image = d.Image
			,Description = t.Description
		from Photo..DocumentTable d
		,Photo..DocumentTypeTable t
		where d.DocumentTypeID = t.[DocumentTypeID]
		and d.AttendanceID = @AttendanceID
	end
 	
	if(@Method = 'Get')
	begin
		if(@DocumentID = 0)
		begin
			select 
			   [DocumentID] = @DocumentID
			  ,[AttendanceID] = @AttendanceID
			  ,[DocumentTypeID] = @DocumentTypeID
			  ,[Image] = @Image
			  ,[Description] = @Description
		end
		else
		begin
			select 
			   [DocumentID] = [DocumentID]
			  ,[AttendanceID] = [AttendanceID]
			  ,[DocumentTypeID] = [DocumentTypeID]
			  ,[Image] = [Image]
			  ,[Description] = [Description]
			  ,[UserID] = [UserLastAccessed]
			from Photo..DocumentTable
			where [DocumentID] = @DocumentID
		end
	end
 
	if(@Method = 'Post')
	begin
		if(@DocumentID = 0)
		begin
			begin try
				insert Photo..DocumentTable([AttendanceID], [DocumentTypeID], [Image], [Description])
							values (@AttendanceID, @DocumentTypeID, @Image, @Description)
			end try
			begin catch
				select @Success = 0, @Message = error_message()
				return -1
			end catch
				select @Success = 1, @Message = 'New Document added Successfully !!'
			return 0
		end
		else
		begin
			begin try
				update Photo..DocumentTable set 
					 [AttendanceID]		= @AttendanceID
					,[DocumentTypeID]	= @DocumentTypeID
					,[Image]			= @Image
					,[Description]		= @Description
					,[UserLastAccessed] = system_user
					,[UserLastUpdated]	= system_user
					,[DateLastAccessed] = getdate()
					,[DateLastUpdated]	= getdate()
				where [DocumentID] = @DocumentID
			end try
			begin catch
				select @Success = 0, @Message = error_message()
				return -1
			end catch
				select @Success = 1, @Message = 'Document Updated Successfully !!'
			return 0
		end
	end
 
	if(@Method = 'Delete')
	begin
		begin try
			Delete from [dbo].[DocumentTable] where [DocumentID] = @DocumentID
		end try
		begin catch
			select @Success = 0, @Message = error_message()
			return -1
		end catch
			select @Success = 1, @Message = 'Document Deleted Successfully !!'
		return 0
	end
 
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_DosageFrequencyList =====
CREATE proc sp_DosageFrequencyList
as
begin
	select
		EnumValue, Description = Code + ' - ' + Description
	from DosageFreqencyTable
	--where EnumValue > -1
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_dosages_update =====
CREATE proc [dbo].[sp_dosages_update]
(
	 @description	varchar(300)
	,@error_number	int = 0			out
	,@error_message sysname = ''	out
)
as
begin

	declare @flag int = 0

	select 
		 @error_message = 'Successful !!'
		,@error_number = 0

	select 
		@flag = count(1)
	from dosages
	where description = @description
	
	if (@flag ! = 0)
	begin
		return 0
	end

	--begin try
	--	insert into dosages(description) 
	--		values (@description)
	--end try
	--begin catch
	--	select 
	--		 @error_number = error_number()
	--		,@error_message = error_message()
	--end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_dosages_view =====

create proc sp_dosages_view
as
begin
	select 
		 dosage_id 
		,description 
	from dosages
	order by description asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_dropdiagram =====

	CREATE PROCEDURE dbo.sp_dropdiagram
	(
		@diagramname 	sysname,
		@owner_id	int	= null
	)
	WITH EXECUTE AS 'dbo'
	AS
	BEGIN
		set nocount on
		declare @theId 			int
		declare @IsDbo 			int
		
		declare @UIDFound 		int
		declare @DiagId			int
	
		if(@diagramname is null)
		begin
			RAISERROR ('Invalid value', 16, 1);
			return -1
		end
	
		EXECUTE AS CALLER;
		select @theId = DATABASE_PRINCIPAL_ID();
		select @IsDbo = IS_MEMBER(N'db_owner'); 
		if(@owner_id is null)
			select @owner_id = @theId;
		REVERT; 
		
		select @DiagId = diagram_id, @UIDFound = principal_id from dbo.sysdiagrams where principal_id = @owner_id and name = @diagramname 
		if(@DiagId IS NULL or (@IsDbo = 0 and @UIDFound <> @theId))
		begin
			RAISERROR ('Diagram does not exist or you do not have permission.', 16, 1)
			return -3
		end
	
		delete from dbo.sysdiagrams where diagram_id = @DiagId;
	
		return 0;
	END
	
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_EmptyBed =====

create proc sp_EmptyBed
(@BedID int, @ErrorNumber int = 0 out, @ErrorMessage sysname = '' out)
as
begin
	declare	@Occupied bit = 0
	
	select @ErrorNumber = 0, @ErrorMessage = 'Success'

	select @Occupied = Occupied from WardBedsTable where BedID = @BedID
	
	if(@Occupied = 0)
	begin
		select @ErrorNumber = 0, @ErrorMessage = 'Bed is Already Empty !!'
		return 0
	end

	begin try
		update WardBedsTable set Occupied = 0,AttendanceID = null where BedID = @BedID
	end try
	begin catch
		select @ErrorNumber = error_number(), @ErrorMessage = error_message()
		return -1
	end catch
		return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_EmptyBeds =====

create proc sp_EmptyBeds
(@WardID int = 0, @ErrorNumber int = 0 out, @ErrorMessage sysname = '' out)
as
begin
	declare @Beds table(BedID int not null primary key)
	declare @BedID int, @Counter int
	
	select @ErrorNumber = 0, @ErrorMessage = 'Success'

	insert @Beds(BedID)
	select b.BedID 
	from WardBedsTable b, attendance a, outcome o
	where b.AttendanceID = a.Attendance_ID
	and a.Outcome_ID = o.Outcome_ID
	and b.Occupied = 1
	and o.io = 'O'
	and (case when @WardID = 0 then 0 else b.WardID end) = @WardID
	
	select @Counter = count(1) from @Beds
	
	if(@Counter = 0)
	begin
		return 0 
	end

	while @Counter > 0
	begin
		select top 1 @BedID = BedID from @Beds
		exec sp_EmptyBed @BedID, @ErrorNumber out, @ErrorMessage out
		delete from @Beds where BedID = @BedID
		select @Counter = count(1) from @Beds
	end
	
	return 0
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_export_nhis_claims =====

CREATE proc [dbo].[sp_export_nhis_claims]
as
begin
---------- Extract Attendance ----------------------------
	insert into nhisclaims..Attendance
	(
	 claimid
	,verifycode
	,claimdate
	,district		
	,facility		
	,facid			
	,insnum			
	,surname		
	,othernames		
	,sex			
	,dob			
	,age			
	,foldernum		
	,opd			
	,ipd			
	,diagnostic		
	,pharmacy		
	,allinc			
	,unbundled		
	,firstvisit		
	,secondvisit	
	,thirdvisit		
	,fourthvisit	
	,duration		
	,outcome		
	,typeofattend	
	,factype		
	,scheme			
	,attendno	
	,tgdrg			
	,tipd			
	,topd			
	,tinv			
	,tpharm			
	,ttotal			
	,opdgdrg		
	,opddes			
	,opdtarrif		
	,spcode			
	,spdesc			
	,cstatus
	,accreditor_id
	,opd_ipd_id
	,attendance_id
	,phys_id
	,copyflag	
	)
	select
		 claimid		= convert(varchar(50), a.attendance_id) + 'N'
		,verify_code	= isnull(a.verify_code, 'XXX' + convert(varchar(50), a.attendance_id)+ 'XXX')
		,claimdate		= a.end_dt
		,district		= 'TECHIMAN MUNICIPAL'
		,facility		= 'OPOKU AGYEMAN HOSPITAL'
		,facid			= 'OAH'
		,insnum			= convert(varchar(255), c.card_no)
		,surname		= convert(varchar(255), upper(p.last_name))
		,othernames		= upper(convert(varchar(255), isnull(p.first_name + ', ' + P.Middle_Name,p.first_name)))
		,sex			= (select description from gender where gender_id = p.gender_id)
		,dob			= p.birth_dt
		,age			= datediff(year,p.birth_dt, getdate())
		,foldernum		= convert(varchar(100),p.folder_no)
		,opd			= (case a.opd_ipd_id when 1 then '-1' else '0' end)
		,ipd			= (case a.opd_ipd_id when 2 then '-1' else '0' end)
		,diagnostic		= (case a.diagnostic when 0 then '0' else '-1' end)
		,pharmacy		= (case a.pharmacy when 0 then '0' else '-1' end)
		,allinc			= (case a.allinc when 0 then '0' else '-1' end)
		,unbundled		= (case a.unbundled when 0 then '0' else '-1' end)
		,firstvisit		= a.start_dt
		,secondvisit	= null
		,thirdvisit		= null
		,fourthvisit	= null
		,duration		= '1'
		,outcome		= convert(varchar(100), o.description)
		,typeofattend	= 'Emergency/Acute Episode'
		,factype		= 'Private District Level'
		,scheme			= 'NATIONAL HEALTH INSURANCE AUTHORITY'
		,attendno		= 1
		,tgdrg			= (select convert(varchar(50),code) from Service_List where Service_ID = dbo.nhis_max_service_id(a.attendance_id))
		,tipd			= (case a.opd_ipd_id when 2 then a.Amt_Accreditor else 0 end)
		,topd			= (case a.opd_ipd_id when 1 then a.Amt_Accreditor else 0 end)
		,tinv			= a.Amt_Lab_Accreditor
		,tpharm			= a.Amt_Prod_Accreditor
		,ttotal			= a.Amt_Accreditor
		,opdgdrg		= (select convert(varchar(15),code) from Service_List where Service_ID = dbo.nhis_max_service_id(a.attendance_id))
		,opddes			= (select convert(varchar(100),Description) from Service_List where Service_ID = dbo.nhis_max_service_id(a.attendance_id))
		,opdtarrif		= a.Amt_Accreditor
		,spcode			= (select convert(varchar(4),code) from Service_List where Service_ID = dbo.nhis_max_service_id(a.attendance_id))
		,spdesc			= (select convert(varchar(50),svc.Description) from Service_List svl, Service_Category svc where svl.Category_ID = svc.category_id and svl.Service_ID = dbo.nhis_max_service_id(a.attendance_id))
		,cstatus		= 'Complete'
		,accreditor_id  = a.Accreditor_ID
		,opd_ipd_id		= a.OPD_IPD_ID
		,attendance_id  = a.attendance_id
		,phys_id		= 23
		,copyflag		= 'Attendance'
	from attendance a
	,facility f
	,facility_types t
	,Facility_Branches b
	,patient_cards c
	,patients p
	,accreditors ac
	,Outcome o, Attendance_Types at
	where a.origin_branch_id = b.branch_id
	and a.accreditor_id = ac.accreditor_id
	and b.facility_id = f.facility_id
	and b.types_id = t.types_id
	and a.card_id = c.card_id
	and c.patient_id = p.patient_id
	and a.Outcome_ID = o.Outcome_ID
	and a.Attendance_Type_ID = at.Attendance_Type_ID
	and a.billing_module_id = 2
	and a.Start_Dt < CONVERT(date, GETDATE())
	and a.OPD_IPD_ID = 1
	and a.attendance_id  not in (select attendance_id from NHISClaims..Attendance)


---------------Extract Diagnosis-----------------------------------------------------------
	insert into nhisclaims..Diagnosis(ClaimID,gdrg,icd,description,catering, amount,FacType)
	select
		claimid		 = convert(varchar(50), att.attendance_id) + 'N'		 
		,gdrg		 = s.Code
		,icd		 = d.Code
		,Description = d.Name 
		,catering	 = (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,amount		 = ad.Amt
		,FacType	 = 'Tarrif'
	from Attendance_Diagnosis	ad
		,attendance				att
		,Diagnosis_List			d
		,Service_List			s
	where ad.Attendance_ID = att.Attendance_ID
	and ad.Diagnosis_ID = d.Diagnosis_ID
	and d.Service_ID = s.Service_ID
	and att.Attendance_ID in (select attendance_id from NHISClaims..Attendance where copyflag = 'Attendance')


---------------Extract Investigations---------------------
	insert into NHISClaims..Investigations(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 2
	and av.payer      = 'A'
	--and av.Amt > 0
	and att.Attendance_ID in (select attendance_id 
								from NHISClaims..Attendance 
								where copyflag = 'Attendance')

---------------Extract Procedures---------------------
	insert into NHISClaims..procedures(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 3
	and av.payer      = 'A'
	and att.Attendance_ID in (select attendance_id 
								from NHISClaims..Attendance 
								where copyflag = 'Attendance')


---------------Extract Drugs---------------------
	insert into NHISClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= prd.Issue_Dt
		,Code			= pty.Code
		,Description	= convert(varchar(200),pty.Name)
		,quantity		= sum(prd.Qty)
		,unitcost		= sum(prd.Unit_Amt)
		,totalcost		= sum(prd.Net_Amt)
		,dosage			= isnull(prd.usage, '**********')
	from Item_Tran_Details_2 prd
	,Attendance				 att
	,Invoice_Items			 inv
	,Product_Packages		 pkg
	,Product_Types			 pty
	where prd.Invoice_Item_ID	= inv.Invoice_Item_ID
	and inv.Product_Package_ID	= pkg.Product_Package_ID
	and pkg.Product_Type_ID		= pty.Product_Type_ID
	and prd.Tran_Log_ID			= att.Tran_Log_ID
	and dbo.get_attendance_item_payer(att.attendance_id, pkg.Product_Type_ID) = 'A'
	and att.Attendance_ID in (select attendance_id 
								from NHISClaims..Attendance 
								where copyflag = 'Attendance')
	group by 
			 att.Attendance_ID
			,convert(varchar(50), att.attendance_id) + 'N'
			,prd.Issue_Dt, pty.Code
			,convert(varchar(200),pty.Name)
			,isnull(prd.usage, '**********')

	update NHISClaims..Attendance set 
		copyflag = 'Lookups'
	where copyflag = 'Attendance'

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_export_nhis_opd_claims =====
CREATE proc [dbo].[sp_export_nhis_opd_claims]
as
begin

	declare @presc table(ClaimID varchar(50)
						,[date] date
						,code varchar(300)
						,description varchar(200)
						,quantity int
						,unitcost decimal(20,6)
						,totalcost decimal(20,6)
						,dosage varchar(300)
						,request_id numeric(30) primary key)

---------- Extract Attendance ----------------------------
	insert into nhisclaims..Attendance
	(claimid
	,verifycode
	,claimdate
	,district		
	,facility		
	,facid			
	,insnum			
	,surname		
	,othernames		
	,sex			
	,dob			
	,age			
	,foldernum		
	,opd			
	,ipd			
	,diagnostic		
	,pharmacy		
	,allinc			
	,unbundled		
	,firstvisit		
	,secondvisit	
	,thirdvisit		
	,fourthvisit	
	,duration		
	,outcome		
	,typeofattend	
	,factype		
	,scheme			
	,attendno	
	,tgdrg			
	,tipd			
	,topd			
	,tinv			
	,tpharm			
	,ttotal			
	,opdgdrg		
	,opddes			
	,opdtarrif		
	,spcode			
	,spdesc			
	,cstatus
	,accreditor_id
	,opd_ipd_id
	,attendance_id
	,phys_id
	,copyflag)
	select
		 claimid		= convert(varchar(50), a.attendance_id) + 'N'
		,verify_code	= isnull(a.verify_code, 'XXX' + convert(varchar(50), a.attendance_id)+ 'XXX')
		,claimdate		= a.end_dt
		,district		= 'TECHIMAN MUNICIPAL'
		,facility		= 'OPOKU AGYEMAN HOSPITAL'
		,facid			= 'OAH'
		,insnum			= convert(varchar(255), c.card_no)
		,surname		= convert(varchar(255), upper(p.last_name))
		,othernames		= upper(convert(varchar(255), isnull(p.first_name + ', ' + P.Middle_Name,p.first_name)))
		,sex			= (select description from gender where gender_id = p.gender_id)
		,dob			= p.birth_dt
		,age			= datediff(year,p.birth_dt, getdate())
		,foldernum		= convert(varchar(100),p.folder_no)
		,opd			= (case a.opd_ipd_id when 1 then '-1' else '0' end)
		,ipd			= (case a.opd_ipd_id when 2 then '-1' else '0' end)
		,diagnostic		= (case a.diagnostic when 0 then '0' else '-1' end)
		,pharmacy		= (case a.pharmacy when 0 then '0' else '-1' end)
		,allinc			= (case a.allinc when 0 then '0' else '-1' end)
		,unbundled		= (case a.unbundled when 0 then '0' else '-1' end)
		,firstvisit		= a.start_dt
		,secondvisit	= null
		,thirdvisit		= null
		,fourthvisit	= null
		,duration		= '1'
		,outcome		= convert(varchar(100), o.description)
		,typeofattend	= 'Emergency/Acute Episode'
		,factype		= 'Private District Level'
		,scheme			= 'NATIONAL HEALTH INSURANCE AUTHORITY'
		,attendno		= 1
		,tgdrg			= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)						
							)

		,tipd			= 0
		,topd			= isnull((select dbo.Branch_Service_Cost(1,service_id,2,getdate())
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							),0)
		,tinv			= 0
		,tpharm			= a.Amt_Prod_Accreditor
		,ttotal			= a.Amt_Accreditor

		,opdgdrg		= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)					
							)

		,opddes			= (select convert(varchar(100),Description) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							)

		,opdtarrif		= (select dbo.Branch_Service_Cost(1,service_id,2,getdate())
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							)
		,spcode			= at.sp_code
		,spdesc			= at.sp_desc
		--,spcode			= (
		--					select convert(varchar(4),code) 
		--					from Service_List 
		--					where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
		--					)
		--,spdesc			= (select convert(varchar(50),svc.Description) 
		--					from Service_List svl, Service_Category svc 
		--					where svl.Category_ID = svc.category_id 
		--					and svl.Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
		--					)
		,cstatus		= 'Complete'
		,accreditor_id  = a.Accreditor_ID
		,opd_ipd_id		= a.OPD_IPD_ID
		,attendance_id  = a.attendance_id
		,phys_id		= 23
		,copyflag		= 'Attendance'
	from attendance a
	,facility f
	,facility_types t
	,Facility_Branches b
	,patient_cards c
	,patients p
	,accreditors ac
	,Outcome o
	,Attendance_Types at
	,nhis_opd_claims_options np
	where a.origin_branch_id = b.branch_id
	and a.accreditor_id = ac.accreditor_id
	and b.facility_id = f.facility_id
	and b.types_id = t.types_id
	and a.card_id = c.card_id
	and c.patient_id = p.patient_id
	and a.Outcome_ID = o.Outcome_ID
	and a.Attendance_Type_ID = at.Attendance_Type_ID
	and at.Attendance_Type_ID = np.attendance_type_id
	and a.billing_module_id = 2
	and a.Start_Dt < CONVERT(date, GETDATE())
	and a.OPD_IPD_ID = 1
	and a.attendance_id  not in (select attendance_id from NHISClaims..Attendance)
	and a.attendance_id  not in (select attendance_id from NHISClaims..DeletedAttendance)

	update NHISClaims..attendance set
		ttotal = isnull(topd,0) + isnull(TPharm,0)
	where copyflag = 'Attendance'

---------------Extract Diagnosis-----------------------------------------------------------
	insert into nhisclaims..Diagnosis(ClaimID,gdrg,icd,description,catering, amount,FacType)
	select
		claimid		 = convert(varchar(50), att.attendance_id) + 'N'		 
		,gdrg		= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)					
							)
		,icd		 = d.Code
		,Description = d.Name 
		,catering	 = 'NonCatering'
		,amt		= (select dbo.Branch_Service_Cost(1,service_id,2,getdate())
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							)
		,FacType	 = 'Tarrif'
	from Attendance_Diagnosis	ad
		,attendance				att
		,Diagnosis_List			d
		,Service_List			s
		,patients				p
		,nhis_opd_claims_options np
	where ad.Attendance_ID = att.Attendance_ID
	and ad.Diagnosis_ID = d.Diagnosis_ID
	and d.Service_ID = s.Service_ID
	and att.Patient_ID = p.Patient_ID
	and att.Attendance_Type_ID = np.attendance_type_id
	and att.Attendance_ID in (select attendance_id from NHISClaims..Attendance where copyflag = 'Attendance')



---------------Extract Investigations---------------------
	insert into NHISClaims..Investigations(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 2
	and av.payer      = 'A'
	and av.Amt > 0
	and att.Attendance_ID in (select attendance_id 
								from NHISClaims..Attendance 
								where copyflag = 'Attendance')


---------------Extract Procedures---------------------
	insert into NHISClaims..procedures(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 3
	and av.payer      = 'A'
	and att.Attendance_ID in (select attendance_id 
								from NHISClaims..Attendance 
								where copyflag = 'Attendance')


---------------Extract Drugs---------------------
	insert into NHISClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= prd.Issue_Dt
		,Code			= pty.Code
		,Description	= convert(varchar(200),pty.Name)
		,quantity		= sum(prd.Qty)
		,unitcost		= sum(prd.Unit_Amt)
		,totalcost		= sum(prd.Net_Amt)
		,dosage			= isnull(prd.usage, '**********')
	from Item_Tran_Details_2 prd
	,Attendance				 att
	,Invoice_Items			 inv
	,Product_Packages		 pkg
	,Product_Types			 pty
	where prd.Invoice_Item_ID	= inv.Invoice_Item_ID
	and inv.Product_Package_ID	= pkg.Product_Package_ID
	and pkg.Product_Type_ID		= pty.Product_Type_ID
	and prd.Tran_Log_ID			= att.Tran_Log_ID
	and pty.Product_Type_ID not in (select Product_Type_ID 
									from Product_Types
									where Name like 'Arteme%Inject%'
									or Name like '%Tramadol%'
									or Name like '%lidocain%'
									or Name like '%snake%')
	and dbo.get_attendance_item_payer(att.attendance_id, pkg.Product_Type_ID) = 'A'
	and att.Attendance_ID in (select attendance_id 
								from NHISClaims..Attendance 
								where copyflag = 'Attendance')
	group by 
			 att.Attendance_ID
			,convert(varchar(50), att.attendance_id) + 'N'
			,prd.Issue_Dt, pty.Code
			,convert(varchar(200),pty.Name)
			,isnull(prd.usage, '**********')


	insert into @presc
	select
			 ClaimID		= convert(varchar(50), at.attendance_id) + 'N'
			,[date]			= ar.request_date
			,Code			= pd.Code
			,Description	= convert(varchar(200),pd.Name)
			,quantity		= 0
			,unitcost		= dbo.fn_branch_product_tariff(1,2,pp.product_package_id,ar.request_date)
			,totalcost		= 0
			,dosage			= isnull(ar.dosage, '**********')
			,request_id		= ar.request_id
	from attendance_product_requests ar
	,attendance at
	,Product_Packages pp
	,Product_Types pt
	,products pd
	where ar.attendance_id		= at.Attendance_ID
	and ar.product_package_id	= pp.Product_Package_ID 
	and pp.Product_Type_ID		= pt.Product_Type_ID
	and pt.Product_ID			= pd.Product_ID
	and pt.Product_Type_ID not in (select Product_Type_ID 
									from Product_Types 
									where Name like 'Arteme%Inject%'
									or Name like '%Tramadol%'
									or Name like '%lidocain%'
									or Name like '%snake%')
	and at.Attendance_ID in (select attendance_id 
									from NHISClaims..Attendance 
									where copyflag = 'Attendance')

	insert into NHISClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select
		ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage
	from @presc
	where request_id not in
	(select p.request_id 
		from NHISClaims..[Medicines Claimed] c, @presc p
		where c.ClaimID = p.ClaimID
		and c.[Date] = p.[date]
		and c.Code = p.code)


	update NHISClaims..Attendance set 
		copyflag = 'Lookups'
	where copyflag = 'Attendance'

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ExportCorpClaimsIPD =====

CREATE proc  [dbo].[sp_ExportCorpClaimsIPD]
as
begin

	declare @presc table(ClaimID varchar(50)
						,[date] date
						,code varchar(300)
						,description varchar(200)
						,quantity int
						,unitcost decimal(20,6)
						,totalcost decimal(20,6)
						,dosage varchar(300)
						,request_id numeric(30) primary key)

---------- Extract Attendance ----------------------------
	insert into CorpClaims..Attendance
	(
	 claimid
	,verifycode
	,claimdate
	,district		
	,facility		
	,facid			
	,insnum			
	,surname		
	,othernames		
	,sex			
	,dob			
	,age			
	,foldernum		
	,opd			
	,ipd			
	,diagnostic		
	,pharmacy		
	,allinc			
	,unbundled		
	,firstvisit		
	,secondvisit	
	,thirdvisit		
	,fourthvisit	
	,duration		
	,outcome		
	,typeofattend	
	,factype		
	,scheme			
	,attendno	
	,tgdrg			
	,tipd			
	,topd			
	,tinv			
	,tpharm			
	,ttotal			
	,opdgdrg		
	,opddes			
	,opdtarrif		
	,spcode			
	,spdesc			
	,cstatus
	,accreditor_id
	,opd_ipd_id
	,attendance_id
	,phys_id
	,copyflag	
	)
	select
		 claimid		= convert(varchar(50), a.attendance_id) + 'N'
		,verify_code	= isnull(a.verify_code, 'XXX' + convert(varchar(50), a.attendance_id)+ 'XXX')
		,claimdate		= a.end_dt
		,district		= 'TECHIMAN MUNICIPAL'
		,facility		= 'OPOKU AGYEMAN HOSPITAL'
		,facid			= 'OAH'
		,insnum			= convert(varchar(255), c.card_no)
		,surname		= convert(varchar(255), upper(p.last_name))
		,othernames		= upper(convert(varchar(255), isnull(p.first_name + ', ' + P.Middle_Name,p.first_name)))
		,sex			= (select description from gender where gender_id = p.gender_id)
		,dob			= p.birth_dt
		,age			= datediff(year,p.birth_dt, getdate())
		,foldernum		= convert(varchar(100),p.folder_no)
		,opd			= (case a.opd_ipd_id when 1 then '-1' else '0' end)
		,ipd			= (case a.opd_ipd_id when 2 then '-1' else '0' end)
		,diagnostic		= (case a.diagnostic when 0 then '0' else '-1' end)
		,pharmacy		= (case a.pharmacy when 0 then '0' else '-1' end)
		,allinc			= (case a.allinc when 0 then '0' else '-1' end)
		,unbundled		= (case a.unbundled when 0 then '0' else '-1' end)
		,firstvisit		= a.start_dt
		,secondvisit	= a.End_Dt
		,thirdvisit		= null
		,fourthvisit	= null
		,duration		= (case when datediff(day,a.start_dt, a.end_dt) = 0 then 1 else datediff(day,a.start_dt, a.end_dt) end)
		,outcome		= convert(varchar(100), o.description)
		,typeofattend	= 'Emergency/Acute Episode'
		,factype		= 'Private District Level'
		,scheme			= upper(ac.Name)
		,attendno		= 1
		,tgdrg			= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = 	dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)				
							)
							
		,tipd			= isnull((select dbo.Branch_Service_Cost(1,service_id,5,getdate())
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							),0)
		,topd			= 0
		,tinv			= 0
		,tpharm			= a.Amt_Prod_Accreditor
		,ttotal			= a.Amt_Accreditor

		,opdgdrg		= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)					
							)

		,opddes			= (select convert(varchar(100),Description) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)

		,opdtarrif		= (select dbo.Branch_Service_Cost(1,service_id,5,getdate())
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)

		,spcode			= (
							select convert(varchar(4),code) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)
		,spdesc			= (select convert(varchar(50),svc.Description) 
							from Service_List svl, Service_Category svc 
							where svl.Category_ID = svc.category_id 
							and svl.Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)
		,cstatus		= 'Complete'
		,accreditor_id  = a.Accreditor_ID
		,opd_ipd_id		= a.OPD_IPD_ID
		,attendance_id  = a.attendance_id
		,phys_id		= 23
		,copyflag		= 'Attendance'
	from attendance a
	,facility f
	,facility_types t
	,Facility_Branches b
	,patient_cards c
	,patients p
	,accreditors ac
	,Outcome o
	,Attendance_Types at
	where a.origin_branch_id = b.branch_id
	and a.accreditor_id = ac.accreditor_id
	and b.facility_id = f.facility_id
	and b.types_id = t.types_id
	and a.card_id = c.card_id
	and c.patient_id = p.patient_id
	and a.Outcome_ID = o.Outcome_ID
	and a.Attendance_Type_ID = at.Attendance_Type_ID
	and a.billing_module_id = 4
	and a.Start_Dt < CONVERT(date, GETDATE())
	and a.OPD_IPD_ID = 2
	and a.Status_ID = 1
	and a.attendance_id  not in (select attendance_id from CorpClaims..Attendance)
	and a.attendance_id  not in (select attendance_id from CorpClaims..DeletedAttendance)
		
	update CorpClaims..attendance set
		ttotal = isnull(tipd,0) + isnull(TPharm,0)
	where copyflag = 'Attendance'

	update CorpClaims..attendance set 
		 DischargeDate = isnull(ClaimDate, CONVERT(date,getdate()))
		,Duration = datediff(day, FirstVisit, isnull(ClaimDate, CONVERT(date,getdate())))
	where copyflag = 'Attendance'
	and DischargeDate is null

---------------Extract Diagnosis \ Non Detension Diagnosis--------------------------------------------------
	insert into CorpClaims..Diagnosis(ClaimID,gdrg,icd,description,catering, amount,FacType)
	select
		claimid			= convert(varchar(50), att.attendance_id) + 'N'		 
		,gdrg			= s.Code
		,icd			= d.Code
		,Description	= d.Name 
		,catering		= 'Catering'
		,amt			= dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt)
		,FacType		= 'Tarrif'
	from Attendance_Diagnosis	ad
		,attendance				att
		,Diagnosis_List			d
		,Service_List			s
	where ad.Attendance_ID = att.Attendance_ID
	and ad.Diagnosis_ID = d.Diagnosis_ID
	and d.Service_ID = s.Service_ID
	and att.Attendance_ID in (select attendance_id from CorpClaims..Attendance where copyflag = 'Attendance')
	--and att.Attendance_ID not in (select attendance_id from outcome_log where outcome_id = 3)
	--and att.Attendance_ID in (select attendance_id from outcome_log where outcome_id = 2)
	order by att.Attendance_ID asc, dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt) desc

---------------Extract Diagnosis \ Detension Diagnosis--------------------------------------------------
	insert into CorpClaims..Diagnosis(ClaimID,gdrg,icd,description,catering, amount,FacType)
	select
		claimid			= convert(varchar(50), att.attendance_id) + 'N'		 
		,gdrg			= (case when datediff(year,p.Birth_Dt, att.Start_Dt) < 12 then 'ZOOM02C' else 'ZOOM02A' end)
		,icd			= d.Code
		,Description	= d.Name 
		,catering		= 'Catering'
		,amt			= dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt)
		,FacType		= 'Tarrif'
	from Attendance_Diagnosis	ad
		,attendance				att
		,Diagnosis_List			d
		,Service_List			s
		,Patients				p
	where ad.Attendance_ID = att.Attendance_ID
	and att.Patient_ID = p.Patient_ID
	and ad.Diagnosis_ID = d.Diagnosis_ID
	and d.Service_ID = s.Service_ID
	and att.Attendance_ID in (select attendance_id from CorpClaims..Attendance where copyflag = 'Attendance')
	--and att.Attendance_ID in (select attendance_id from outcome_log where outcome_id = 3)
	order by att.Attendance_ID asc, dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt) desc


---------------Extract Investigations---------------------
	insert into CorpClaims..Investigations(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 2
	and av.payer      = 'A'
	and av.Amt > 0
	and att.Attendance_ID in (select attendance_id 
								from CorpClaims..Attendance 
								where copyflag = 'Attendance')

---------------Extract Procedures---------------------
	insert into CorpClaims..procedures(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 3
	and av.payer      = 'A'
	and att.Attendance_ID in (select attendance_id 
								from CorpClaims..Attendance 
								where copyflag = 'Attendance')


---------------Extract Drugs---------------------
	insert into CorpClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= prd.Issue_Dt
		,Code			= pty.Code
		,Description	= convert(varchar(200),pty.Name)
		,quantity		= sum(prd.Qty)
		,unitcost		= sum(prd.Unit_Amt)
		,totalcost		= sum(prd.Net_Amt)
		,dosage			= isnull(prd.usage, '**********')
	from Item_Tran_Details_2 prd
	,Attendance				 att
	,Invoice_Items			 inv
	,Product_Packages		 pkg
	,Product_Types			 pty
	where prd.Invoice_Item_ID	= inv.Invoice_Item_ID
	and inv.Product_Package_ID	= pkg.Product_Package_ID
	and pkg.Product_Type_ID		= pty.Product_Type_ID
	and prd.Tran_Log_ID			= att.Tran_Log_ID
	and dbo.get_attendance_item_payer(att.attendance_id, pkg.Product_Type_ID) = 'A'
	and att.Attendance_ID in (select attendance_id 
								from CorpClaims..Attendance 
								where copyflag = 'Attendance')
	group by 
			 att.Attendance_ID
			,convert(varchar(50), att.attendance_id) + 'N'
			,prd.Issue_Dt, pty.Code
			,convert(varchar(200),pty.Name)
			,isnull(prd.usage, '**********')


	insert into @presc
	select
			 ClaimID		= convert(varchar(50), at.attendance_id) + 'N'
			,[date]			= ar.request_date
			,Code			= pd.Code
			,Description	= convert(varchar(200),pd.Name)
			,quantity		= 0
			,unitcost		= dbo.fn_branch_product_tariff(1,2,pp.product_package_id,ar.request_date)
			,totalcost		= 0
			,dosage			= isnull(ar.dosage, '**********')
			,request_id		= ar.request_id
	from attendance_product_requests ar
	,attendance at
	,Product_Packages pp
	,Product_Types pt
	,products pd
	where ar.attendance_id		= at.Attendance_ID
	and ar.product_package_id	= pp.Product_Package_ID 
	and pp.Product_Type_ID		= pt.Product_Type_ID
	and pt.Product_ID			= pd.Product_ID
	and at.Attendance_ID in (select attendance_id 
									from CorpClaims..Attendance 
									where copyflag = 'Attendance')

	insert into CorpClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select
		ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage
	from @presc
	where request_id not in
	(select p.request_id 
		from CorpClaims..[Medicines Claimed] c, @presc p
		where c.ClaimID = p.ClaimID
		and c.[Date] = p.[date]
		and c.Code = p.code)


	update CorpClaims..Attendance set 
		copyflag = 'Lookups'
	where copyflag = 'Attendance'

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ExportCorpClaimsOPD =====

CREATE proc [dbo].[sp_ExportCorpClaimsOPD]
as
begin
	--select * from NHISClaims..MyCompany

	--declare @presc table(ClaimID varchar(50)
	--					,[date] date
	--					,code varchar(300)
	--					,description varchar(200)
	--					,quantity int
	--					,unitcost decimal(20,6)
	--					,totalcost decimal(20,6)
	--					,dosage varchar(300)
	--					,request_id numeric(30) primary key)

---------- Extract Attendance ----------------------------
	insert CorpClaims..Attendance
	(claimid
	,verifycode
	,claimdate
	,district		
	,facility		
	,facid			
	,insnum			
	,surname		
	,othernames		
	,sex			
	,dob			
	,age			
	,foldernum		
	,opd			
	,ipd			
	,diagnostic		
	,pharmacy		
	,allinc			
	,unbundled		
	,firstvisit		
	,secondvisit	
	,thirdvisit		
	,fourthvisit	
	,duration		
	,outcome		
	,typeofattend	
	,factype		
	,scheme			
	,attendno	
	,tgdrg			
	,tipd			
	,topd			
	,tinv			
	,tpharm			
	,ttotal			
	,opdgdrg		
	,opddes			
	,opdtarrif		
	,spcode			
	,spdesc			
	,cstatus
	,accreditor_id
	,opd_ipd_id
	,attendance_id
	,phys_id
	,copyflag)
	select
		 claimid		= convert(varchar(50), a.attendance_id) + 'N'
		,verify_code	= isnull(a.verify_code, 'XXX' + convert(varchar(50), a.attendance_id)+ 'XXX')
		,claimdate		= a.end_dt
		,district		= 'TAMALE METROPOLITAN'
		,facility		= 'FUO COMMUNITY HOSPITAL'
		,facid			= 'FCH'
		,insnum			= convert(varchar(255), c.card_no)
		,surname		= convert(varchar(255), upper(p.last_name))
		,othernames		= upper(convert(varchar(255), isnull(p.first_name + ', ' + P.Middle_Name,p.first_name)))
		,sex			= (select description from gender where gender_id = p.gender_id)
		,dob			= p.birth_dt
		,age			= datediff(year,p.birth_dt, getdate())
		,foldernum		= convert(varchar(100),p.folder_no)
		,opd			= (case a.opd_ipd_id when 1 then '-1' else '0' end)
		,ipd			= (case a.opd_ipd_id when 2 then '-1' else '0' end)
		,diagnostic		= (case a.diagnostic when 0 then '0' else '-1' end)
		,pharmacy		= (case a.pharmacy when 0 then '0' else '-1' end)
		,allinc			= (case a.allinc when 0 then '0' else '-1' end)
		,unbundled		= (case a.unbundled when 0 then '0' else '-1' end)
		,firstvisit		= a.start_dt
		,secondvisit	= null
		,thirdvisit		= null
		,fourthvisit	= null
		,duration		= '1'
		,outcome		= convert(varchar(100), o.description)
		,typeofattend	= 'Emergency/Acute Episode'
		,factype		= 'Private District Level'
		,scheme			= upper(ac.Name)
		,attendno		= 1
		,tgdrg			= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)						
							)

		,tipd			= 0
		,topd			= isnull((select dbo.Branch_Service_Cost(1,service_id,2,getdate())
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							),0)
		,tinv			= 0
		,tpharm			= a.Amt_Prod_Accreditor
		,ttotal			= a.Amt_Accreditor

		,opdgdrg		= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)					
							)

		,opddes			= (select convert(varchar(100),Description) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							)

		,opdtarrif		= (select dbo.Branch_Service_Cost(1,service_id,2,getdate())
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							)
		,spcode			= at.sp_code
		,spdesc			= at.sp_desc
		,cstatus		= 'Complete'
		,accreditor_id  = a.Accreditor_ID
		,opd_ipd_id		= a.OPD_IPD_ID
		,attendance_id  = a.attendance_id
		,phys_id		= 23
		,copyflag		= 'Attendance'
	from attendance a
	,facility f
	,facility_types t
	,Facility_Branches b
	,patient_cards c
	,patients p
	,accreditors ac
	,Outcome o
	,Attendance_Types at
	,nhis_opd_claims_options np
	where a.origin_branch_id = b.branch_id
	and a.accreditor_id = ac.accreditor_id
	and b.facility_id = f.facility_id
	and b.types_id = t.types_id
	and a.card_id = c.card_id
	and c.patient_id = p.patient_id
	and a.Outcome_ID = o.Outcome_ID
	and a.Attendance_Type_ID = at.Attendance_Type_ID
	and at.Attendance_Type_ID = np.attendance_type_id
	and a.billing_module_id = 4
	and a.Start_Dt < CONVERT(date, GETDATE())
	and a.OPD_IPD_ID = 1
	and a.attendance_id  not in (select attendance_id from CorpClaims..Attendance)
	and a.attendance_id  not in (select attendance_id from CorpClaims..DeletedAttendance)

	--update CorpClaims..attendance set
	--	ttotal = isnull(topd,0) + isnull(TPharm,0)
	--where copyflag = 'Attendance'

---------------Extract Diagnosis-----------------------------------------------------------
	insert CorpClaims..Diagnosis(ClaimID,gdrg,icd,description,catering, amount,FacType)
	select
		claimid		 = convert(varchar(50), att.attendance_id) + 'N'		 
		,gdrg		= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)					
							)
		,icd		 = d.Code
		,Description = d.Name 
		,catering	 = 'NonCatering'
		,amt		= (select dbo.Branch_Service_Cost(1,service_id,2,getdate())
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							)
		,FacType	 = 'Tarrif'
	from Attendance_Diagnosis	ad
		,attendance				att
		,Diagnosis_List			d
		,Service_List			s
		,patients				p
		,nhis_opd_claims_options np
	where ad.Attendance_ID = att.Attendance_ID
	and ad.Diagnosis_ID = d.Diagnosis_ID
	and d.Service_ID = s.Service_ID
	and att.Patient_ID = p.Patient_ID
	and att.Attendance_Type_ID = np.attendance_type_id
	and att.Attendance_ID in (select attendance_id from CorpClaims..Attendance where copyflag = 'Attendance')


---------------Extract Investigations---------------------
	insert CorpClaims..Investigations(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 2
	and av.payer      = 'A'
	and av.Amt > 0
	and att.Attendance_ID in (select attendance_id 
								from CorpClaims..Attendance 
								where copyflag = 'Attendance')

---------------Extract Procedures---------------------
	insert CorpClaims..procedures(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 3
	and av.payer      = 'A'
	and att.Attendance_ID in (select attendance_id 
								from CorpClaims..Attendance 
								where copyflag = 'Attendance')


---------------Extract Drugs---------------------
	insert CorpClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= prd.Issue_Dt
		,Code			= pty.Code
		,Description	= convert(varchar(200),pty.Name)
		,quantity		= sum(prd.Qty)
		,unitcost		= sum(prd.Unit_Amt)
		,totalcost		= sum(prd.Net_Amt)
		,dosage			= isnull(prd.usage, '**********')
	from Item_Tran_Details_2 prd
	,Attendance				 att
	,Invoice_Items			 inv
	,Product_Packages		 pkg
	,Product_Types			 pty
	where prd.Invoice_Item_ID	= inv.Invoice_Item_ID
	and inv.Product_Package_ID	= pkg.Product_Package_ID
	and pkg.Product_Type_ID		= pty.Product_Type_ID
	and prd.Tran_Log_ID			= att.Tran_Log_ID
	and dbo.get_attendance_item_payer(att.attendance_id, pkg.Product_Type_ID) = 'A'
	and att.Attendance_ID in (select attendance_id 
								from CorpClaims..Attendance 
								where copyflag = 'Attendance')
	group by 
			 att.Attendance_ID
			,convert(varchar(50), att.attendance_id) + 'N'
			,prd.Issue_Dt, pty.Code
			,convert(varchar(200),pty.Name)
			,isnull(prd.usage, '**********')


	;with x as(
	select
			 ClaimID		= convert(varchar(50), at.attendance_id) + 'N'
			,[date]			= ar.request_date
			,Code			= pd.Code
			,Description	= convert(varchar(200),pd.Name)
			,quantity		= 0
			,unitcost		= dbo.fn_branch_product_tariff(1,2,pp.product_package_id,ar.request_date)
			,totalcost		= 0
			,dosage			= isnull(ar.dosage, '**********')
			,request_id		= ar.request_id
	from attendance_product_requests ar
	,attendance at
	,Product_Packages pp
	,Product_Types pt
	,products pd
	where ar.attendance_id		= at.Attendance_ID
	and ar.product_package_id	= pp.Product_Package_ID 
	and pp.Product_Type_ID		= pt.Product_Type_ID
	and pt.Product_ID			= pd.Product_ID
	and at.Attendance_ID in (select attendance_id 
									from CorpClaims..Attendance 
									where copyflag = 'Attendance')
				)

	insert CorpClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select
		ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage
	from x
	where request_id not in
	(select p.request_id 
		from CorpClaims..[Medicines Claimed] c, x p
		where c.ClaimID = p.ClaimID
		and c.[Date] = p.[date]
		and c.Code = p.code)


	update CorpClaims..Attendance set 
		copyflag = 'Lookups'
	where copyflag = 'Attendance'

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ExportNHISDETClaims =====

CREATE proc [dbo].[sp_ExportNHISDETClaims]
as
begin

---------- Extract Attendance ----------------------------
	insert nhisclaims..Attendance
	(
		 claimid
		,verifycode
		,claimdate
		,district		
		,facility		
		,facid			
		,insnum			
		,surname		
		,othernames		
		,sex			
		,dob			
		,age			
		,foldernum		
		,opd			
		,ipd			
		,diagnostic		
		,pharmacy		
		,allinc			
		,unbundled		
		,firstvisit		
		,secondvisit	
		,thirdvisit		
		,fourthvisit	
		,duration		
		,outcome		
		,typeofattend	
		,factype		
		,scheme			
		,attendno	
		,tgdrg			
		,tipd			
		,topd			
		,tinv			
		,tpharm			
		,ttotal			
		,opdgdrg		
		,opddes			
		,opdtarrif		
		,spcode			
		,spdesc			
		,cstatus
		,accreditor_id
		,opd_ipd_id
		,attendance_id
		,phys_id
		,copyflag	
	)
	select
		 claimid		= n.ClaimID
		,verify_code	= isnull(a.verify_code, 'XXX' + convert(varchar(50), a.attendance_id)+ 'XXX')
		,claimdate		= a.end_dt
		,district		= 'TAMALE METROPOLITAN'
		,facility		= 'FUO COMMUNITY HOSPITAL'
		,facid			= 'FCH'
		,insnum			= convert(varchar(255), c.card_no)
		,surname		= convert(varchar(255), upper(p.last_name))
		,othernames		= upper(convert(varchar(255), isnull(p.first_name + ', ' + P.Middle_Name,p.first_name)))
		,sex			= (select description from gender where gender_id = p.gender_id)
		,dob			= p.birth_dt
		,age			= datediff(year,p.birth_dt, getdate())
		,foldernum		= convert(varchar(100),p.folder_no)
		,opd			= (case a.opd_ipd_id when 1 then '-1' else '0' end)
		,ipd			= (case a.opd_ipd_id when 2 then '-1' else '0' end)
		,diagnostic		= (case a.diagnostic when 0 then '0' else '-1' end)
		,pharmacy		= (case a.pharmacy when 0 then '0' else '-1' end)
		,allinc			= (case a.allinc when 0 then '0' else '-1' end)
		,unbundled		= (case a.unbundled when 0 then '0' else '-1' end)
		,firstvisit		= a.start_dt
		,secondvisit	= a.End_Dt
		,thirdvisit		= null
		,fourthvisit	= null
		,duration		= (case when datediff(day,a.start_dt, a.end_dt) = 0 then 1 else datediff(day,a.start_dt, a.end_dt) end)
		,outcome		= convert(varchar(100), o.description)
		,typeofattend	= 'Emergency/Acute Episode'
		,factype		= 'Private District Level'
		,scheme			= 'NATIONAL HEALTH INSURANCE AUTHORITY'
		,attendno		= 1
		,tgdrg			= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = 	dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)				
							)
							
		,tipd			= isnull((select dbo.Branch_Service_Cost(1,service_id,5,getdate())
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							),0)
		,topd			= 0
		,tinv			= 0
		,tpharm			= a.Amt_Prod_Accreditor
		,ttotal			= a.Amt_Accreditor

		,opdgdrg		= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)					
							)

		,opddes			= (select convert(varchar(100),Description) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)

		,opdtarrif		= (select dbo.Branch_Service_Cost(1,service_id,5,getdate())
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)

		,spcode			= (
							select convert(varchar(4),code) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)
		,spdesc			= (select convert(varchar(50),svc.Description) 
							from Service_List svl, Service_Category svc 
							where svl.Category_ID = svc.category_id 
							and svl.Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)
		,cstatus		= 'Complete'
		,accreditor_id  = a.Accreditor_ID
		,opd_ipd_id		= a.OPD_IPD_ID
		,attendance_id  = a.attendance_id
		,phys_id		= 23
		,copyflag		= 'Attendance'
	from attendance a
	,facility f
	,facility_types t
	,Facility_Branches b
	,patient_cards c
	,patients p
	,accreditors ac
	,Outcome o
	,Attendance_Types at
	,NightlyNHISTable n
	where a.origin_branch_id = b.branch_id
	and a.accreditor_id = ac.accreditor_id
	and b.facility_id = f.facility_id
	and b.types_id = t.types_id
	and a.card_id = c.card_id
	and c.patient_id = p.patient_id
	and a.Outcome_ID = o.Outcome_ID
	and a.Attendance_Type_ID = at.Attendance_Type_ID
	and a.Attendance_ID = n.AttendanceID
	and n.OPDIPDID = 3
		
	update NHISClaims..attendance set
		ttotal = isnull(tipd,0) + isnull(TPharm,0)
	from NHISClaims..attendance a, NightlyNHISTable n
	where a.attendance_id = n.AttendanceID
	and n.OPDIPDID = 3

	update NHISClaims..attendance set 
		 DischargeDate = isnull(ClaimDate, CONVERT(date,getdate()))
		,Duration = datediff(day, FirstVisit, isnull(ClaimDate, CONVERT(date,getdate())))
	from NHISClaims..attendance a, NightlyNHISTable n
	where a.attendance_id = n.AttendanceID
	and n.OPDIPDID = 3
	and a.DischargeDate is null

-------------Extract Diagnosis \ Detension Diagnosis--------------------------------------------------
	insert nhisclaims..Diagnosis(ClaimID,gdrg,icd,description,catering, amount,FacType)
	select
		 claimid		= n.ClaimID		 
		,gdrg			= (case when datediff(year,p.Birth_Dt, att.Start_Dt) < 12 then 'ZOOM02C' else 'ZOOM02A' end)
		,icd			= d.Code
		,Description	= d.Name 
		,catering		= 'Catering'
		,amt			= dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt)
		,FacType		= 'Tarrif'
	from Attendance_Diagnosis	ad
		,attendance				att
		,Diagnosis_List			d
		,Service_List			s
		,Patients				p
		,NightlyNHISTable		n
		,NHISClaims..attendance c
	where ad.Attendance_ID	= att.Attendance_ID
	and att.Patient_ID		= p.Patient_ID
	and ad.Diagnosis_ID		= d.Diagnosis_ID
	and d.Service_ID		= s.Service_ID
	and att.Attendance_ID	= n.AttendanceID
	and n.ClaimID			= c.ClaimID
	and n.OPDIPDID			= 3
	order by att.Attendance_ID asc, dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt) desc

-------------Extract Investigations---------------------
	insert NHISClaims..Investigations(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= n.ClaimID
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		--,amount			= av.Amt
		,amount			= 0
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
		,NightlyNHISTable	n
		,NHISClaims..attendance t
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 2
	and av.payer      = 'A'
	and av.Amt > 0
	and att.Attendance_ID = n.AttendanceID
	and n.ClaimID		= t.ClaimID
	and n.OPDIPDID		= 3


---------------Extract Procedures---------------------
	insert NHISClaims..procedures(ClaimID,[date],gdrg,description,catering,Unit, amount, FacType)
	select 
		 ClaimID		= n.ClaimID
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,Unit			= av.Amt
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
		,NightlyNHISTable	n
		,NHISClaims..attendance t
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 3
	and av.payer      = 'A'
	and att.Attendance_ID = n.AttendanceID
	and n.ClaimID	= t.ClaimID
	and n.OPDIPDID	= 3


--select * from 
--nhisclaims..[Medicines Claimed] c, nhisclaims..Attendance a, NightlyNHISTable n
--where c.claimid =  a.claimid
--and a.attendance_id = n.AttendanceID
--and n.OPDIPDID	= 3
--go


---------------Extract Drugs---------------------
	insert NHISClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select 
		 ClaimID		= n.ClaimID
		,[date]			= prd.Issue_Dt
		,Code			= pty.Code
		,Description	= convert(varchar(200),pty.Name)
		,quantity		= sum(prd.Qty)
		,unitcost		= sum(prd.Unit_Amt)
		,totalcost		= sum(prd.Net_Amt)
		,dosage			= isnull(prd.usage, '**********')
	from Item_Tran_Details_2 prd
	,Attendance				 att
	,Invoice_Items			 inv
	,Product_Packages		 pkg
	,Product_Types			 pty
	,inventory				 v
	,NightlyNHISTable		 n
	,NHISClaims..attendance  c
	where prd.Invoice_Item_ID	= inv.Invoice_Item_ID
	and inv.Product_Package_ID	= pkg.Product_Package_ID
	and pkg.Product_Type_ID		= pty.Product_Type_ID
	and prd.Tran_Log_ID			= att.Tran_Log_ID
	and prd.Detail_Log_ID		= v.detail_log_id
	and pty.Product_Type_ID not in
									(select Product_Type_ID 
									from Product_Types
									where Name like 'Arteme%Inject%'
									or Name like '%Tramadol%'
									or Name like '%lidocain%'
									or Name like '%snake%')
	and v.payer = 'A'
	and att.Attendance_ID = n.AttendanceID
	and n.ClaimID		= c.ClaimID
	and n.OPDIPDID = 3
	group by 
			 att.Attendance_ID
			,n.ClaimID
			,prd.Issue_Dt, pty.Code
			,convert(varchar(200),pty.Name)
			,isnull(prd.usage, '**********')

	delete from  NightlyNHISPrescibeTable
	
	insert NightlyNHISPrescibeTable
	select
			 ClaimID		= n.ClaimID
			,[date]			= ar.request_date
			,Code			= pd.Code
			,Description	= convert(varchar(200),pd.Name)
			,quantity		= 0
			,unitcost		= dbo.fn_branch_product_tariff(1,2,pp.product_package_id,ar.request_date)
			,totalcost		= 0
			,dosage			= isnull(ar.dosage, '**********')
			,request_id		= ar.request_id
	from attendance_product_requests ar
	,attendance at
	,Product_Packages pp
	,Product_Types pt
	,products pd
	,NightlyNHISTable n
	,NHISClaims..attendance c
	where ar.attendance_id			= at.Attendance_ID
		and at.Attendance_ID		= n.AttendanceID
		and n.ClaimID				= c.ClaimID
		and ar.product_package_id	= pp.Product_Package_ID 
		and pp.Product_Type_ID		= pt.Product_Type_ID
		and pt.Product_ID			= pd.Product_ID
		and n.OPDIPDID				= 3
		and pt.Product_Type_ID not in 
									(select Product_Type_ID 
										from Product_Types
										where Name like 'Arteme%Inject%'
										or Name like '%Tramadol%'
										or Name like '%lidocain%'
										or Name like '%snake%')

	insert NHISClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select
		ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage
	from NightlyNHISPrescibeTable
	where RequestID not in
	(select p.RequestID 
		from 
		 NHISClaims..[Medicines Claimed] c
		,NightlyNHISPrescibeTable p
		where c.ClaimID = p.ClaimID
		and c.[Date] = p.[date]
		and c.Code = p.code)

	update NHISClaims..Attendance set 
		copyflag = 'Lookups'
	where copyflag = 'Attendance'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ExportNHISIPDClaims =====

CREATE proc [dbo].[sp_ExportNHISIPDClaims]
as
begin

---------- Extract Attendance ----------------------------
	insert nhisclaims..Attendance
	(
		 claimid
		,verifycode
		,claimdate
		,district		
		,facility		
		,facid			
		,insnum			
		,surname		
		,othernames		
		,sex			
		,dob			
		,age			
		,foldernum		
		,opd			
		,ipd			
		,diagnostic		
		,pharmacy		
		,allinc			
		,unbundled		
		,firstvisit		
		,secondvisit	
		,thirdvisit		
		,fourthvisit	
		,duration		
		,outcome		
		,typeofattend	
		,factype		
		,scheme			
		,attendno	
		,tgdrg			
		,tipd			
		,topd			
		,tinv			
		,tpharm			
		,ttotal			
		,opdgdrg		
		,opddes			
		,opdtarrif		
		,spcode			
		,spdesc			
		,cstatus
		,accreditor_id
		,opd_ipd_id
		,attendance_id
		,phys_id
		,copyflag	
	)
	select
		 claimid		= n.ClaimID
		,verify_code	= isnull(a.verify_code, 'XXX' + convert(varchar(50), a.attendance_id)+ 'XXX')
		,claimdate		= a.end_dt
		,district		= 'TAMALE METROPOLITAN'
		,facility		= 'FUO COMMUNITY HOSPITAL'
		,facid			= 'FCH'
		,insnum			= convert(varchar(255), c.card_no)
		,surname		= convert(varchar(255), upper(p.last_name))
		,othernames		= upper(convert(varchar(255), isnull(p.first_name + ', ' + P.Middle_Name,p.first_name)))
		,sex			= (select description from gender where gender_id = p.gender_id)
		,dob			= p.birth_dt
		,age			= datediff(year,p.birth_dt, getdate())
		,foldernum		= convert(varchar(100),p.folder_no)
		,opd			= (case a.opd_ipd_id when 1 then '-1' else '0' end)
		,ipd			= (case a.opd_ipd_id when 2 then '-1' else '0' end)
		,diagnostic		= (case a.diagnostic when 0 then '0' else '-1' end)
		,pharmacy		= (case a.pharmacy when 0 then '0' else '-1' end)
		,allinc			= (case a.allinc when 0 then '0' else '-1' end)
		,unbundled		= (case a.unbundled when 0 then '0' else '-1' end)
		,firstvisit		= a.start_dt
		,secondvisit	= a.End_Dt
		,thirdvisit		= null
		,fourthvisit	= null
		,duration		= (case when datediff(day,a.start_dt, a.end_dt) = 0 then 1 else datediff(day,a.start_dt, a.end_dt) end)
		,outcome		= convert(varchar(100), o.description)
		,typeofattend	= 'Emergency/Acute Episode'
		,factype		= 'Private District Level'
		,scheme			= 'NATIONAL HEALTH INSURANCE AUTHORITY'
		,attendno		= 1
		,tgdrg			= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = 	dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)				
							)
							
		,tipd			= isnull((select dbo.Branch_Service_Cost(1,service_id,5,getdate())
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							),0)
		,topd			= 0
		,tinv			= 0
		,tpharm			= a.Amt_Prod_Accreditor
		,ttotal			= a.Amt_Accreditor

		,opdgdrg		= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)					
							)

		,opddes			= (select convert(varchar(100),Description) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)

		,opdtarrif		= (select dbo.Branch_Service_Cost(1,service_id,5,getdate())
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)

		,spcode			= (
							select convert(varchar(4),code) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)
		,spdesc			= (select convert(varchar(50),svc.Description) 
							from Service_List svl, Service_Category svc 
							where svl.Category_ID = svc.category_id 
							and svl.Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)
		,cstatus		= 'Complete'
		,accreditor_id  = a.Accreditor_ID
		,opd_ipd_id		= a.OPD_IPD_ID
		,attendance_id  = a.attendance_id
		,phys_id		= 23
		,copyflag		= 'Attendance'
	from attendance a
	,facility f
	,facility_types t
	,Facility_Branches b
	,patient_cards c
	,patients p
	,accreditors ac
	,Outcome o
	,Attendance_Types at
	,NightlyNHISTable n
	where a.origin_branch_id = b.branch_id
	and a.accreditor_id = ac.accreditor_id
	and b.facility_id = f.facility_id
	and b.types_id = t.types_id
	and a.card_id = c.card_id
	and c.patient_id = p.patient_id
	and a.Outcome_ID = o.Outcome_ID
	and a.Attendance_Type_ID = at.Attendance_Type_ID
	and a.Attendance_ID = n.AttendanceID
	and n.OPDIPDID = 2
		
	update NHISClaims..attendance set
		ttotal = isnull(tipd,0) + isnull(TPharm,0)
	from NHISClaims..attendance a, NightlyNHISTable n
	where a.attendance_id = n.AttendanceID
	and n.OPDIPDID = 2

	update NHISClaims..attendance set 
		 DischargeDate = isnull(ClaimDate, CONVERT(date,getdate()))
		,Duration = datediff(day, FirstVisit, isnull(ClaimDate, CONVERT(date,getdate())))
	from NHISClaims..attendance a, NightlyNHISTable n
	where a.attendance_id = n.AttendanceID
	and n.OPDIPDID = 2
	and a.DischargeDate is null


---------------Extract Diagnosis \ Non Detension Diagnosis--------------------------------------------------
	insert nhisclaims..Diagnosis(ClaimID,gdrg,icd,description,catering, amount,FacType)
	select
		claimid			= n.ClaimID	 
		,gdrg			= s.Code
		,icd			= d.Code
		,Description	= d.Name 
		,catering		= 'Catering'
		,amt			= dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt)
		,FacType		= 'Tarrif'
	from Attendance_Diagnosis	ad
		,attendance				att
		,Diagnosis_List			d
		,Service_List			s
		,NightlyNHISTable		n
		,NHISClaims..attendance c
	where ad.Attendance_ID = att.Attendance_ID
	and ad.Diagnosis_ID = d.Diagnosis_ID
	and d.Service_ID = s.Service_ID
	and att.Attendance_ID = n.AttendanceID
	and n.ClaimID		= c.ClaimID
	and n.OPDIPDID		= 2
	order by att.Attendance_ID asc, dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt) desc


-------------Extract Investigations---------------------
	insert NHISClaims..Investigations(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= n.ClaimID
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		--,amount			= av.Amt
		,amount			= 0
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
		,NightlyNHISTable	n
		,NHISClaims..attendance t
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 2
	and av.payer      = 'A'
	and av.Amt > 0
	and att.Attendance_ID = n.AttendanceID
	and n.ClaimID		= t.ClaimID
	and n.OPDIPDID		= 2


---------------Extract Procedures---------------------
	insert NHISClaims..procedures(ClaimID,[date],gdrg,description,catering, Unit, amount, FacType)
	select 
		 ClaimID		= n.ClaimID
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,unit			= av.Amt
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
		,NightlyNHISTable	n
		,NHISClaims..attendance t
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 3
	and av.payer      = 'A'
	and att.Attendance_ID = n.AttendanceID
	and n.ClaimID	= t.ClaimID
	and n.OPDIPDID = 2


---------------Extract Drugs---------------------
	insert NHISClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select 
		 ClaimID		= n.ClaimID
		,[date]			= prd.Issue_Dt
		,Code			= pty.Code
		,Description	= convert(varchar(200),pty.Name)
		,quantity		= sum(prd.Qty)
		,unitcost		= sum(prd.Unit_Amt)
		,totalcost		= sum(prd.Net_Amt)
		,dosage			= isnull(prd.usage, '**********')
	from Item_Tran_Details_2 prd
	,Attendance				 att
	,Invoice_Items			 inv
	,Product_Packages		 pkg
	,Product_Types			 pty
	,inventory				 v
	,NightlyNHISTable		 n
	,NHISClaims..attendance  c
	where prd.Invoice_Item_ID	= inv.Invoice_Item_ID
	and inv.Product_Package_ID	= pkg.Product_Package_ID
	and pkg.Product_Type_ID		= pty.Product_Type_ID
	and prd.Tran_Log_ID			= att.Tran_Log_ID
	and prd.Detail_Log_ID		= v.detail_log_id
	and pty.Product_Type_ID not in
									(select Product_Type_ID 
									from Product_Types
									where Name like 'Arteme%Inject%'
									or Name like '%Tramadol%'
									or Name like '%lidocain%'
									or Name like '%snake%')
	and v.payer = 'A'
	and att.Attendance_ID = n.AttendanceID
	and n.ClaimID		= c.ClaimID
	and n.OPDIPDID = 2
	group by 
			 att.Attendance_ID
			,n.ClaimID
			,prd.Issue_Dt, pty.Code
			,convert(varchar(200),pty.Name)
			,isnull(prd.usage, '**********')

	delete from  NightlyNHISPrescibeTable
	
	insert NightlyNHISPrescibeTable
	select
			 ClaimID		= n.ClaimID
			,[date]			= ar.request_date
			,Code			= pd.Code
			,Description	= convert(varchar(200),pd.Name)
			,quantity		= 0
			,unitcost		= dbo.fn_branch_product_tariff(1,2,pp.product_package_id,ar.request_date)
			,totalcost		= 0
			,dosage			= isnull(ar.dosage, '**********')
			,request_id		= ar.request_id
	from attendance_product_requests ar
	,attendance at
	,Product_Packages pp
	,Product_Types pt
	,products pd
	,NightlyNHISTable n
	,NHISClaims..attendance c
	where ar.attendance_id			= at.Attendance_ID
		and at.Attendance_ID		= n.AttendanceID
		and n.ClaimID				= c.ClaimID
		and ar.product_package_id	= pp.Product_Package_ID 
		and pp.Product_Type_ID		= pt.Product_Type_ID
		and pt.Product_ID			= pd.Product_ID
		and n.OPDIPDID				= 2
		and pt.Product_Type_ID not in 
									(select Product_Type_ID 
										from Product_Types
										where Name like 'Arteme%Inject%'
										or Name like '%Tramadol%'
										or Name like '%lidocain%'
										or Name like '%snake%')

	insert NHISClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select
		ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage
	from NightlyNHISPrescibeTable
	where RequestID not in
	(select p.RequestID 
		from 
		 NHISClaims..[Medicines Claimed] c
		,NightlyNHISPrescibeTable p
		where c.ClaimID = p.ClaimID
		and c.[Date] = p.[date]
		and c.Code = p.code)

	update NHISClaims..Attendance set 
		copyflag = 'Lookups'
	where copyflag = 'Attendance'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ExportNHISOPDClaims =====

CREATE proc [dbo].[sp_ExportNHISOPDClaims]
as
begin
	
---------- Extract Attendance ----------------------------
	insert nhisclaims..Attendance
	(claimid
	,verifycode
	,claimdate
	,district		
	,facility		
	,facid			
	,insnum			
	,surname		
	,othernames		
	,sex			
	,dob			
	,age			
	,foldernum		
	,opd			
	,ipd			
	,diagnostic		
	,pharmacy		
	,allinc			
	,unbundled		
	,firstvisit		
	,secondvisit	
	,thirdvisit		
	,fourthvisit	
	,duration		
	,outcome		
	,typeofattend	
	,factype		
	,scheme			
	,attendno	
	,tgdrg			
	,tipd			
	,topd			
	,tinv			
	,tpharm			
	,ttotal			
	,opdgdrg		
	,opddes			
	,opdtarrif		
	,spcode			
	,spdesc			
	,cstatus
	,accreditor_id
	,opd_ipd_id
	,attendance_id
	,phys_id
	,copyflag)
	select
		 claimid		= n.ClaimID
		,verify_code	= isnull(a.verify_code, 'XXX' + convert(varchar(50), a.attendance_id)+ 'XXX')
		,claimdate		= a.end_dt
		,district		= 'TAMALE METROPOLITAN'
		,facility		= 'FUO COMMUNITY HOSPITAL'
		,facid			= 'FCH'
		,insnum			= convert(varchar(255), c.card_no)
		,surname		= convert(varchar(255), upper(p.last_name))
		,othernames		= upper(convert(varchar(255), isnull(p.first_name + ', ' + P.Middle_Name,p.first_name)))
		,sex			= (select description from gender where gender_id = p.gender_id)
		,dob			= p.birth_dt
		,age			= datediff(year,p.birth_dt, getdate())
		,foldernum		= convert(varchar(100),p.folder_no)
		,opd			= (case a.opd_ipd_id when 1 then '-1' else '0' end)
		,ipd			= (case a.opd_ipd_id when 2 then '-1' else '0' end)
		,diagnostic		= (case a.diagnostic when 0 then '0' else '-1' end)
		,pharmacy		= (case a.pharmacy when 0 then '0' else '-1' end)
		,allinc			= (case a.allinc when 0 then '0' else '-1' end)
		,unbundled		= (case a.unbundled when 0 then '0' else '-1' end)
		,firstvisit		= a.start_dt
		,secondvisit	= null
		,thirdvisit		= null
		,fourthvisit	= null
		,duration		= '1'
		,outcome		= convert(varchar(100), o.description)
		,typeofattend	= 'Emergency/Acute Episode'
		,factype		= 'Private District Level'
		,scheme			= 'NATIONAL HEALTH INSURANCE AUTHORITY'
		,attendno		= 1
		,tgdrg			= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)						
							)

		,tipd			= 0
		,topd			= isnull((select dbo.Branch_Service_Cost(1,service_id,2,getdate())
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							),0)
		,tinv			= 0
		,tpharm			= a.Amt_Prod_Accreditor
		,ttotal			= a.Amt_Accreditor

		,opdgdrg		= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)					
							)

		,opddes			= (select convert(varchar(100),Description) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							)

		,opdtarrif		= (select dbo.Branch_Service_Cost(1,service_id,2,getdate())
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							)
		,spcode			= at.sp_code
		,spdesc			= at.sp_desc
		--,spcode			= (
		--					select convert(varchar(4),code) 
		--					from Service_List 
		--					where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
		--					)
		--,spdesc			= (select convert(varchar(50),svc.Description) 
		--					from Service_List svl, Service_Category svc 
		--					where svl.Category_ID = svc.category_id 
		--					and svl.Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
		--					)
		,cstatus		= 'Complete'
		,accreditor_id  = a.Accreditor_ID
		,opd_ipd_id		= a.OPD_IPD_ID
		,attendance_id  = a.attendance_id
		,phys_id		= 23
		,copyflag		= 'Attendance'
	from attendance a
	,facility f
	,facility_types t
	,Facility_Branches b
	,patient_cards c
	,patients p
	,accreditors ac
	,Outcome o
	,Attendance_Types at
	,nhis_opd_claims_options np
	,NightlyNHISTable n
	where a.origin_branch_id = b.branch_id
	and a.accreditor_id = ac.accreditor_id
	and b.facility_id = f.facility_id
	and b.types_id = t.types_id
	and a.card_id = c.card_id
	and c.patient_id = p.patient_id
	and a.Outcome_ID = o.Outcome_ID
	and a.Attendance_Type_ID = at.Attendance_Type_ID
	and at.Attendance_Type_ID = np.attendance_type_id
	and a.Attendance_ID = n.AttendanceID
	and n.OPDIPDID = 1


	update NHISClaims..attendance set
		ttotal = isnull(topd,0) + isnull(TPharm,0)
	from NHISClaims..attendance a, NightlyNHISTable n
	where a.attendance_id = n.AttendanceID
	and n.OPDIPDID = 1

---------------Extract Diagnosis-----------------------------------------------------------
	insert nhisclaims..Diagnosis(ClaimID,gdrg,icd,description,catering, amount,FacType)
	select
		claimid		 = n.ClaimID		 
		,gdrg		= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)					
							)
		,icd		 = d.Code
		,Description = d.Name 
		,catering	 = 'NonCatering'
		,amt		= (select dbo.Branch_Service_Cost(1,service_id,2,getdate())
							from Service_List 
							where Service_ID = (case when datediff(year,p.birth_dt, getdate()) > 11 then np.adult_service_id else np.child_service_id end)
							)
		,FacType	 = 'Tarrif'
	from Attendance_Diagnosis	ad
		,attendance				att
		,Diagnosis_List			d
		,Service_List			s
		,patients				p
		,nhis_opd_claims_options np
		,NightlyNHISTable		n
		,NHISClaims..Attendance c
	where ad.Attendance_ID = att.Attendance_ID
	and ad.Diagnosis_ID = d.Diagnosis_ID
	and d.Service_ID = s.Service_ID
	and att.Patient_ID = p.Patient_ID
	and att.Attendance_Type_ID = np.attendance_type_id
	and att.Attendance_ID = n.AttendanceID
	and n.ClaimID	= c.ClaimID
	and n.OPDIPDID = 1
	
-------------Extract Investigations---------------------
	insert NHISClaims..Investigations(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= n.ClaimID
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		--,amount			= av.Amt
		,amount			= 0
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
		,NightlyNHISTable	n
		,NHISClaims..attendance t
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 2
	and av.payer      = 'A'
	and av.Amt > 0
	and att.Attendance_ID = n.AttendanceID
	and n.ClaimID		= t.ClaimID
	and n.OPDIPDID		= 1

---------------Extract Procedures---------------------
	insert NHISClaims..procedures(ClaimID,[date],gdrg,description,catering,Unit, amount, FacType)
	select 
		 ClaimID		= n.ClaimID
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,Unit			= av.Amt
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
		,NightlyNHISTable	n
		,NHISClaims..attendance t
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 3
	and av.payer      = 'A'
	and att.Attendance_ID = n.AttendanceID
	and n.ClaimID	= t.ClaimID
	and n.OPDIPDID = 1


---------------Extract Drugs---------------------
	insert NHISClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select 
		 ClaimID		= n.ClaimID
		,[date]			= prd.Issue_Dt
		,Code			= pty.Code
		,Description	= convert(varchar(200),pty.Name)
		,quantity		= sum(prd.Qty)
		,unitcost		= sum(prd.Unit_Amt)
		,totalcost		= sum(prd.Net_Amt)
		,dosage			= isnull(prd.usage, '**********')
	from Item_Tran_Details_2 prd
	,Attendance				 att
	,Invoice_Items			 inv
	,Product_Packages		 pkg
	,Product_Types			 pty
	,inventory				 v
	,NightlyNHISTable		 n
	,NHISClaims..attendance  c
	where prd.Invoice_Item_ID	= inv.Invoice_Item_ID
	and inv.Product_Package_ID	= pkg.Product_Package_ID
	and pkg.Product_Type_ID		= pty.Product_Type_ID
	and prd.Tran_Log_ID			= att.Tran_Log_ID
	and prd.Detail_Log_ID		= v.detail_log_id
	and pty.Product_Type_ID not in
									(select Product_Type_ID 
									from Product_Types
									where Name like 'Arteme%Inject%'
									or Name like '%Tramadol%'
									or Name like '%lidocain%'
									or Name like '%snake%')
	--and dbo.get_attendance_item_payer(att.attendance_id, pkg.Product_Type_ID) = 'A'
	and v.payer = 'A'
	and att.Attendance_ID = n.AttendanceID
	and n.ClaimID		= c.ClaimID
	and n.OPDIPDID = 1
	group by 
			 att.Attendance_ID
			,n.ClaimID
			,prd.Issue_Dt, pty.Code
			,convert(varchar(200),pty.Name)
			,isnull(prd.usage, '**********')

	delete from  NightlyNHISPrescibeTable
	
	insert NightlyNHISPrescibeTable
	select
			 ClaimID		= n.ClaimID
			,[date]			= ar.request_date
			,Code			= pd.Code
			,Description	= convert(varchar(200),pd.Name)
			,quantity		= 0
			,unitcost		= dbo.fn_branch_product_tariff(1,2,pp.product_package_id,ar.request_date)
			,totalcost		= 0
			,dosage			= isnull(ar.dosage, '**********')
			,request_id		= ar.request_id
	from attendance_product_requests ar
	,attendance at
	,Product_Packages pp
	,Product_Types pt
	,products pd
	,NightlyNHISTable n
	,NHISClaims..attendance c
	where ar.attendance_id		= at.Attendance_ID
	and at.Attendance_ID		= n.AttendanceID
	and n.ClaimID				= c.ClaimID
	and ar.product_package_id	= pp.Product_Package_ID 
	and pp.Product_Type_ID		= pt.Product_Type_ID
	and pt.Product_ID			= pd.Product_ID
	and n.OPDIPDID				= 1
	and pt.Product_Type_ID not in 
								(select Product_Type_ID 
									from Product_Types
									where Name like 'Arteme%Inject%'
									or Name like '%Tramadol%'
									or Name like '%lidocain%'
									or Name like '%snake%')

	insert NHISClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select
		ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage
	from NightlyNHISPrescibeTable
	where RequestID not in
	(select p.RequestID 
		from 
		 NHISClaims..[Medicines Claimed] c
		,NightlyNHISPrescibeTable p
		where c.ClaimID = p.ClaimID
		and c.[Date] = p.[date]
		and c.Code = p.code)

	update NHISClaims..Attendance set 
		copyflag = 'Lookups'
	where copyflag = 'Attendance'

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_extract_drug_prices =====
CREATE proc [dbo].[sp_extract_drug_prices]
as

/* insert products */
insert into Products(Code,Name,SubCategory_ID)
select code,name,1 from temp_products

/* drugs cash and carry outpatient*/
insert into Product_Tariff
(
	 Batch_ID
	,Tariff_Code_ID
	,Product_Package_ID
	,Effective_Dt
	,Amt
	,WareHouse_ID
)
select 
	 Batch_ID = 1
	,Tariff_Code_ID = c.Tariff_Code_ID
	,Product_Package_ID = p.Product_Package_ID
	,Effective_Dt = CONVERT(date,GETDATE())
	,Amt = t.cash
	,WareHouse_ID = 1
from temp_products t, Product_Types y, Product_Packages p, Tariff_Codes c
where t.code = y.Code
and y.Product_Type_ID = p.Product_Type_ID
and c.Tariff_Code_ID = 1
order by t.cash asc


/* drugs cash and carry inpatient */
insert into Product_Tariff
(
	 Batch_ID
	,Tariff_Code_ID
	,Product_Package_ID
	,Effective_Dt
	,Amt
	,WareHouse_ID
)
select 
	 Batch_ID = 1
	,Tariff_Code_ID = c.Tariff_Code_ID
	,Product_Package_ID = p.Product_Package_ID
	,Effective_Dt = CONVERT(date,GETDATE())
	,Amt = t.cash
	,WareHouse_ID = 1
from temp_products t, Product_Types y, Product_Packages p, Tariff_Codes c
where t.code = y.Code
and y.Product_Type_ID = p.Product_Type_ID
and c.Tariff_Code_ID = 4


/* drugs nhis outpatient*/
insert into Product_Tariff
(
	 Batch_ID
	,Tariff_Code_ID
	,Product_Package_ID
	,Effective_Dt
	,Amt
	,WareHouse_ID
)
select 
	 Batch_ID = 1
	,Tariff_Code_ID = c.Tariff_Code_ID
	,Product_Package_ID = p.Product_Package_ID
	,Effective_Dt = CONVERT(date,GETDATE())
	,Amt = t.nhis
	,WareHouse_ID = 1
from temp_products t, Product_Types y, Product_Packages p, Tariff_Codes c
where t.code = y.Code
and y.Product_Type_ID = p.Product_Type_ID
and c.Tariff_Code_ID = 2


/* drugs nhis inpatient */
insert into Product_Tariff
(
	 Batch_ID
	,Tariff_Code_ID
	,Product_Package_ID
	,Effective_Dt
	,Amt
	,WareHouse_ID
)
select 
	 Batch_ID = 1
	,Tariff_Code_ID = c.Tariff_Code_ID
	,Product_Package_ID = p.Product_Package_ID
	,Effective_Dt = CONVERT(date,GETDATE())
	,Amt = t.nhis
	,WareHouse_ID = 1
from temp_products t, Product_Types y, Product_Packages p, Tariff_Codes c
where t.code = y.Code
and y.Product_Type_ID = p.Product_Type_ID
and c.Tariff_Code_ID = 5


/*
select * from Product_Tariff
go
select * from Tariff_Codes
go
select * from temp_products
select * from Product_Types
*/

--select * from Product_Types
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_extract_nhis_claim =====

CREATE proc [dbo].[sp_extract_nhis_claim]
(@attendance_id bigint)
as
begin

	declare @form_id bigint, @catering varchar(25), @tran_log_id bigint

	delete from nhis_claims where attendance_id = @attendance_id


	insert into nhis_claims
	(
	 claimid
	,claimdate
	,district		
	,facility		
	,facid			
	,insnum			
	,surname		
	,othernames		
	,sex			
	,dob			
	,age			
	,foldernum		
	,opd			
	,ipd			
	,diagnostic		
	,pharmacy		
	,allinc			
	,unbundled		
	,firstvisit		
	,secondvisit	
	,thirdvisit		
	,fourthvisit	
	,duration		
	,outcome		
	,typeofattend	
	,factype		
	,scheme			
	,attendno	
	,tgdrg			
	,tipd			
	,topd			
	,tinv			
	,tpharm			
	,ttotal			
	,opdgdrg		
	,opddes			
	,opdtarrif		
	,spcode			
	,spdesc			
	,cstatus
	,accreditor_id
	,opd_ipd_id
	,attendance_id		
	)

	select
		 claimid		= 'N' + convert(varchar(50), a.attendance_id)
		,claimdate		= a.end_dt
		,district		= convert(varchar(100), b.province)
		,facility		= convert(varchar(255), b.name)
		,facid			= convert(varchar(100), b.code)
		,insnum			= convert(varchar(255), c.card_no)
		,surname		= convert(varchar(255), p.last_name)
		,othernames		= convert(varchar(255), isnull(p.first_name + ', ' + P.Middle_Name,p.first_name))
		,sex			= (select description from gender where gender_id = p.gender_id)
		,dob			= p.birth_dt
		,age			= datediff(year,p.birth_dt, getdate())
		,foldernum		= convert(varchar(100),p.folder_no)
		,opd			= (case a.opd_ipd_id when 1 then '-1' else '0' end)
		,ipd			= (case a.opd_ipd_id when 2 then '-1' else '0' end)
		,diagnostic		= (case a.diagnostic when 0 then '0' else '-1' end)
		,pharmacy		= (case a.pharmacy when 0 then '0' else '-1' end)
		,allinc			= (case a.allinc when 0 then '0' else '-1' end)
		,unbundled		= (case a.unbundled when 0 then '0' else '-1' end)
		,firstvisit		= a.start_dt
		,secondvisit	= null
		,thirdvisit		= null
		,fourthvisit	= null
		,duration		= '1'
		,outcome		= convert(varchar(100), o.description)
		,typeofattend	= convert(varchar(100), at.description)
		,factype		= convert(varchar(100), t.Description)
		,scheme			= ac.name
		,attendno		= 1
		,tgdrg			= (select convert(varchar(50),code) from Service_List where Service_ID = dbo.nhis_max_service_id(a.attendance_id))
		,tipd			= (case a.opd_ipd_id when 2 then a.Amt_Accreditor else 0 end)
		,topd			= (case a.opd_ipd_id when 1 then a.Amt_Accreditor else 0 end)
		,tinv			= a.Amt_Lab_Accreditor
		,tpharm			= a.Amt_Prod_Accreditor
		,ttotal			= a.Amt_Accreditor
		,opdgdrg		= (select convert(varchar(15),code) from Service_List where Service_ID = dbo.nhis_max_service_id(a.attendance_id))
		,opddes			= (select convert(varchar(100),Description) from Service_List where Service_ID = dbo.nhis_max_service_id(a.attendance_id))
		,opdtarrif		= a.Amt_Accreditor
		,spcode			= (select convert(varchar(4),code) from Service_List where Service_ID = dbo.nhis_max_service_id(a.attendance_id))
		,spdesc			= (select convert(varchar(50),svc.Description) from Service_List svl, Service_Category svc where svl.Category_ID = svc.category_id and svl.Service_ID = dbo.nhis_max_service_id(a.attendance_id))
		,cstatus		= 'Complete'
		,accreditor_id  = a.Accreditor_ID
		,opd_ipd_id		= a.OPD_IPD_ID
		,attendance_id  = a.attendance_id
	from attendance a, facility f, facility_types t
	, Facility_Branches b
	,patient_cards c, patients p, accreditors ac
	,Outcome o, Attendance_Types at
	where a.origin_branch_id = b.branch_id
	and a.accreditor_id = ac.accreditor_id
	and b.facility_id = f.facility_id
	and b.types_id = t.types_id
	and a.card_id = c.card_id
	and c.patient_id = p.patient_id
	and a.Outcome_ID = o.Outcome_ID
	and a.Attendance_Type_ID = at.Attendance_Type_ID
	and a.billing_module_id = 2
	and a.attendance_id = @attendance_id
	
	
		/* get sub details */
		select 
			@form_id = SCOPE_IDENTITY()
		   ,@catering = (case att.opd_ipd_id when 1 then 'Catering' else 'NonCatering' end)
		   ,@tran_log_id = Tran_Log_ID
		from Attendance att
		where att.attendance_id = @attendance_id

	
	
		/* insert diagnosis */
		insert into nhis_claim_diagnosis(form_id,gdrg,icd,description,catering, amount)
		select 
			 form_id = @form_id
			,gdrg = s.Code
			,icd = d.Code
			,Description = d.Name 
			,catering = @catering
			,amount = ad.Amt
		from Attendance_Diagnosis ad,Diagnosis_List d,Service_List s
		where ad.Diagnosis_ID = d.Diagnosis_ID
		and d.Service_ID = s.Service_ID
		and ad.Attendance_ID = @attendance_id



		/* insert investigations */
		insert into nhis_claim_investigations(form_id,[date],gdrg,description,catering, amount)
		select 
			 form_id = @form_id
			,[date] = av.Service_Dt
			,gdrg = s.Code
			,Description = s.Description
			,catering = @catering
			,amount = av.Amt
		from Attendance_Service av,Service_List s, Service_Category c
		where av.Service_ID = s.Service_ID
		and s.Category_ID = c.Category_ID
		and c.Group_ID = 2
		and av.Attendance_ID = @attendance_id
	
	
	
		/* insert Procedures */
		insert into nhis_claim_procedures(form_id,[date],gdrg,description,catering, amount)
		select 
			 form_id = @form_id
			,[date] = av.Service_Dt
			,gdrg = s.Code
			,Description = s.Description
			,catering = @catering
			,amount = av.Amt
		from Attendance_Service av,Service_List s, Service_Category c
		where av.Service_ID = s.Service_ID
		and s.Category_ID = c.Category_ID
		and c.Group_ID = 3
		and av.Attendance_ID = @attendance_id
		

		/* insert drugs */
		insert into nhis_claim_drugs(form_id,[date],code,description,quantity,unitcost,totalcost,dosage)
		select 
			 form_id = @form_id
			,[date] = prd.Issue_Dt
			,Code = pty.Code
			,Description = convert(varchar(200),pty.Name)
			,quantity = sum(prd.Qty)
			,unitcost = sum(prd.Unit_Amt)
			,totalcost = sum(prd.Net_Amt)
			,dosage = isnull(prd.usage, '---')
		from Item_Tran_Details_2 prd, Invoice_Items inv, Product_Packages pkg, Product_Types pty
		where prd.Invoice_Item_ID = inv.Invoice_Item_ID
		and inv.Product_Package_ID = pkg.Product_Package_ID
		and pkg.Product_Type_ID = pty.Product_Type_ID
		and prd.Tran_Log_ID = @tran_log_id
		group by prd.Issue_Dt, pty.Code, convert(varchar(200),pty.Name), isnull(prd.usage, '---')
		

		
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_extract_purge_tables =====

CREATE proc [dbo].[sp_extract_purge_tables]
as

	return 0

	delete from Item_Tran_Details_2

	delete from Item_Tran_Details_3

	delete from Tran_Log_Map

	delete from Detail_Log_Map

	delete from Item_Tran_Log

	delete from Item_Detail_Log

	delete from Product_Tariff

	delete from Service_Tariff

	delete from Attendance

	delete from Product_Types

	delete from Products

	truncate table temp_products


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_FinancialCategoryView =====
create proc sp_FinancialCategoryView
as
begin
	select
		 CategoryID = CategoryID
		,Description = upper(Description)
	from FinancialCategoryTable
	order by Description asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_fluid_types_add =====

create proc sp_fluid_types_add
(@description	sysname
,@error_number	int		= 0  out
,@error_message sysname = '' out)
as
begin

	select @error_number = 0, @error_message = 'Successfull !'

	if exists(select 1 from fluid_types where description = @description)
	begin
		return @error_number
	end

	begin try
		insert into fluid_types(description) values (@description)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_fluid_types_view =====

create proc sp_fluid_types_view
as
begin
	select
		 FluidTypeId = fluid_type_id
		,Description = description
	from fluid_types
	order by description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_get_patient_queue_getnext =====
CREATE proc sp_get_patient_queue_getnext
(
	 @patient_id	bigint	= 0		out
	,@error_number	int		= 0		out
	,@error_message sysname	= ''	out
)
as
begin
	declare 
		 @dept_id	 int		 = dbo.get_dept_id(default)
		,@session_id bigint		 = dbo.get_session_id()
		,@queue_id	 numeric(30) = dbo.get_my_picked_queue_id()
		,@flag		 int		 = 0

	select 
		 @error_number	= 0
		,@error_message = 'Successful !!'

	if(@queue_id > 0)
	begin
		select
			@patient_id = patient_id
		from queue_patients
		where queue_id = @queue_id

		select @error_number = 0, @error_message = 'Please Re-direct this Patient Before Picking Next !!'
		return 0
	end

		select 
			@flag = count(1)
		from queue_patients q, patients p, Gender g, qpriority qt, qstatus qs, qdepts qd
		where q.patient_id = p.patient_id
		and p.gender_id = g.gender_id
		and q.priority_id = qt.priority_id
		and q.status_id = qs.status_id
		and q.dept_id = qd.dept_id
		and q.session_id = @session_id
		and q.dept_id = @dept_id
		and q.status_id = 3

	if(@flag = 0)
	begin
		set @patient_id = 0
		select @error_number = -2, @error_message = 'Theres No Patient Waiting At The Momment !!'
		return 0
	end


		select top 1
			@queue_id = q.queue_id
		from queue_patients q, patients p, Gender g, qpriority qt, qstatus qs, qdepts qd
		where q.patient_id = p.patient_id
		and p.gender_id = g.gender_id
		and q.priority_id = qt.priority_id
		and q.status_id = qs.status_id
		and q.dept_id = qd.dept_id
		and q.session_id = @session_id
		and q.dept_id = @dept_id
		and q.status_id = 3
		order by q.priority_id asc, q.history_id asc


	exec sp_queue_patient_pick 
			 @queue_id		= @queue_id
			,@error_number	= @error_number out
			,@error_message	= @error_message out

	if (@error_number ! = 0)
	begin
		set @patient_id = 0
		return 0
	end

	select
		@patient_id = patient_id
	from queue_patients
	where queue_id = @queue_id

	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_get_patient_queue_id =====

CREATE proc sp_get_patient_queue_id
(
	 @patient_id	bigint
	,@queue_id		numeric(30)		out
	,@error_number	int = 0			out
	,@error_message sysname = ''	out
)
as
begin
	set @queue_id = dbo.fn_get_patient_queue_id(@patient_id)

	select 
		 @error_number	= 0
		,@error_message = 'Successful !!'

	if (@queue_id > 0)
	begin
		return 0
	end

	exec sp_queue_patients_add 
	   @patient_id		= @patient_id
	  ,@queue_id		= @queue_id		out
	  ,@error_number	= @error_number out
	  ,@error_message	= @error_message out

	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_get_patient_queue_redirect =====
CREATE proc sp_get_patient_queue_redirect
(
	 @patient_id	bigint
	,@dept_id		int
	,@priority_id	tinyint		 = null
	,@error_number	int			 = 0	out
	,@error_message sysname		 = ''	out
)
as
begin
	declare @queue_id numeric(30)

	select 
		 @error_number	= 0
		,@error_message = 'Successful !!'

	exec sp_get_patient_queue_id
		 @patient_id	= @patient_id
		,@queue_id		= @queue_id		out
	    ,@error_number	= @error_number out
	    ,@error_message	= @error_number out

		if (@error_number ! = 0)
		begin
			return -1
		end

		exec sp_queue_patient_redirect
			 @queue_id		= @queue_id
			,@dept_id		= @dept_id
			,@priority_id	= @priority_id
			,@error_number	= @error_number out
			,@error_message	= @error_number out
		
		set @queue_id = 0

		return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_GetBackGround =====
CREATE proc sp_GetBackGround
as
begin
	select top 1
		ImageBytes
	from BackGroundImageTable
	order by ImageID desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_GetMedicalNotes =====

create proc sp_GetMedicalNotes
(@AttendanceID bigint, @CategoryID smallint)
as
begin
	select
		 NoteID
		,Notes
	from MedicalNotesTable
	where AttendanceID = @AttendanceID
	and CategoryID = @CategoryID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_GetNHISCardDetails =====

create proc sp_GetNHISCardDetails
 @PatientID  int
,@CardNumber nvarchar(50) out
,@CardTypeID smallint out
,@CardExist bit out
as
begin
	select @CardExist = count(1) from Patient_Cards where Patient_ID = @PatientID and Payment_Mode_ID = 2

	if @CardExist = 0
	begin
		select @CardNumber = '', @CardTypeID = 0
		return 0
	end

	select 
		 @CardNumber = Card_No
		,@CardTypeID = (case when len(Card_No) in (8,9) then 0 else 1 end)
	from Patient_Cards where Payment_Mode_ID = 2 and Patient_ID = @PatientID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_GetTopUpServiceID =====
create proc sp_GetTopUpServiceID
(@ServiceID int, @TopUpServiceID  int = 0 out, @ErrorNumber int = 0 out, @ErrorMessage sysname = '' out)
as
begin
	declare 
		 @Code			varchar(10)
		,@Description	varchar(200)
		,@Counter		int = 0
		,@Sub			int = 0
		,@CodeStr		varchar(10)
		,@DescriptionStr varchar(200)
		,@HasTopUp		bit
	
	
	select 
		 @HasTopUp = dbo.FnHasTopUpService(@ServiceID)
		,@ErrorNumber = 0
		,@ErrorMessage = 'Success'
	
	if(@HasTopUp = 1)
	begin
		set @TopUpServiceID = dbo.FnGetTopUpServiceID(@ServiceID)
		return 0
	end
	
	
	select @CodeStr = 'TP'+ Code, @Counter = 1, @DescriptionStr = 'TOP-UP ' + Description from Service_List where Service_ID = @ServiceID
	
	while @Counter > 0
	begin
		if(@Sub = 0)
		begin
			set @Code  = @CodeStr
		end

		if(@Sub != 0)
		begin
			set @Code  = @CodeStr + convert(nvarchar(10),@Sub)
		end
		
		set @Sub = @Sub + 1
		
		select @Counter = count(1) from Service_List where Code = @Code	
	end
	
	
	select @Counter = 1, @Sub = 0
	
	while @Counter > 0
	begin
		if(@Sub = 0)
		begin
			set @Description  = @DescriptionStr
		end

		if(@Sub != 0)
		begin
			set @Description  = @DescriptionStr + convert(nvarchar(10),@Sub)
		end
		
		set @Sub = @Sub + 1
		
		select @Counter = count(1) from Service_List where Description = @Description
	end
	
	insert Service_List(Category_ID,Code,Description,result_type_id,IsTopUp) values (15,@Code,@Description,1,1)
	
	select @TopUpServiceID = scope_identity()
	
	insert AccreditorServiceTopUps(BillingModuleID,ServiceID,TopUpServiceID,Active,Description)
	select 
		 BillingModuleID = 2
		,ServiceID		 = s.Service_ID
		,TopUpServiceID	 = @TopUpServiceID
		,Active			 = 1
		,Description	 = s.Description + ' TOP-UP'
	from Service_List s
	where Service_ID = @ServiceID
	
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_GetWardBeds =====
CREATE proc sp_GetWardBeds
(@WardID int)
as
begin
	select
		 NB		 = row_number() over (order by b.BedID)
		,BedName = b.BedName
		,Occupied = b.Occupied
		,ImageKey = (case when Occupied = 1 then 'Full' else 'Empty' end)
		,BedAction = (case when Occupied = 1 then 'Empty Bed' else 'Assign Bed' end)
		,BedID = b.BedID
		,Description  = (select convert(nvarchar(512), p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name)
						from attendance a, Patients p 
						where a.Patient_ID = p.Patient_ID 
						and a.Attendance_ID = b.AttendanceID)
						
		,Gender  = (select g.Description
						from attendance a, Patients p, Gender g
						where a.Patient_ID = p.Patient_ID
						and p.Gender_ID = g.Gender_ID
						and a.Attendance_ID = b.AttendanceID)
						
		,Age  = (select dbo.FnGetAge(p.Birth_Dt)
						from attendance a, Patients p 
						where a.Patient_ID = p.Patient_ID 
						and a.Attendance_ID = b.AttendanceID)
						
		,Status  = (select c.Description
						from attendance a, outcome c
						where a.Outcome_ID = c.Outcome_ID 
						and a.Attendance_ID = b.AttendanceID)
						
		,Duration  = (select dbo.FnGetDuration(a.start_dt,getdate())
						from attendance a
						where a.Attendance_ID = b.AttendanceID)
	from WardBedsTable b
	where b.WardID = @WardID
	order by b.BedID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_GetWardInfo =====
create proc sp_GetWardInfo
(@WardID int)
as
begin
	select
		 WardID = w.ward_id
		,Name = w.name
		,BedRate = dbo.format#(w.BedRate,'#.##')
		,BedCapacity = dbo.format#(w.BedCapacity,'#')
		,BedOccupied = dbo.format#(w.BedOccupied,'#')
		,BedEmpty = dbo.format#(w.BedEmpty,'#')
		,Admitted = dbo.format#(w.Admitted,'#')
		,Detained = dbo.format#(w.Detained,'#')
	from wards w
	where ward_id = @WardID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_GrantUserPermit =====

create proc sp_GrantUserPermit
(@Username		sysname
,@MenuID		int
,@AccessType	char(1) = ''
,@ErrorNumber	int		= 0  out
,@ErrorMessage  sysname = '' out)
as
begin
	declare @hasaccess bit = 0

			select
				 @hasaccess  =  (case @AccessType 
								when 'V' then dbo.fn_has_menu_permit(@MenuID, @username,'View')
								when 'U' then  dbo.fn_has_menu_permit(@MenuID, @username,'Update')
								end)
				,@ErrorMessage = ''
				,@ErrorNumber = 0

	begin try
		if (@AccessType = 'V')
		begin
			if(@hasaccess = 0)
			begin
				insert app_menu_users(menu_id,name,allow_update) values
				(@MenuID,@username,0)
			end
		end

		if (@AccessType = 'U')
		begin
			if(@hasaccess = 0)
			begin
				update app_menu_users set
					allow_update = 1
				where menu_id = @MenuID
				and name = @username
			end
		end
	end try
	begin catch
		select 
			 @ErrorMessage = error_message()
			,@ErrorNumber = error_number()
	end catch
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_helpdiagramdefinition =====

	CREATE PROCEDURE dbo.sp_helpdiagramdefinition
	(
		@diagramname 	sysname,
		@owner_id	int	= null 		
	)
	WITH EXECUTE AS N'dbo'
	AS
	BEGIN
		set nocount on

		declare @theId 		int
		declare @IsDbo 		int
		declare @DiagId		int
		declare @UIDFound	int
	
		if(@diagramname is null)
		begin
			RAISERROR (N'E_INVALIDARG', 16, 1);
			return -1
		end
	
		execute as caller;
		select @theId = DATABASE_PRINCIPAL_ID();
		select @IsDbo = IS_MEMBER(N'db_owner');
		if(@owner_id is null)
			select @owner_id = @theId;
		revert; 
	
		select @DiagId = diagram_id, @UIDFound = principal_id from dbo.sysdiagrams where principal_id = @owner_id and name = @diagramname;
		if(@DiagId IS NULL or (@IsDbo = 0 and @UIDFound <> @theId ))
		begin
			RAISERROR ('Diagram does not exist or you do not have permission.', 16, 1);
			return -3
		end

		select version, definition FROM dbo.sysdiagrams where diagram_id = @DiagId ; 
		return 0
	END
	
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_helpdiagrams =====

	CREATE PROCEDURE dbo.sp_helpdiagrams
	(
		@diagramname sysname = NULL,
		@owner_id int = NULL
	)
	WITH EXECUTE AS N'dbo'
	AS
	BEGIN
		DECLARE @user sysname
		DECLARE @dboLogin bit
		EXECUTE AS CALLER;
			SET @user = USER_NAME();
			SET @dboLogin = CONVERT(bit,IS_MEMBER('db_owner'));
		REVERT;
		SELECT
			[Database] = DB_NAME(),
			[Name] = name,
			[ID] = diagram_id,
			[Owner] = USER_NAME(principal_id),
			[OwnerID] = principal_id
		FROM
			sysdiagrams
		WHERE
			(@dboLogin = 1 OR USER_NAME(principal_id) = @user) AND
			(@diagramname IS NULL OR name = @diagramname) AND
			(@owner_id IS NULL OR principal_id = @owner_id)
		ORDER BY
			4, 5, 1
	END
	
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Inpatients =====

create proc sp_Inpatients
as
begin
	select
		 claimid		= convert(varchar(50), a.attendance_id) + 'N'
		,claimdate		= a.end_dt
		,insnum			= convert(varchar(255), c.card_no)
		,surname		= convert(varchar(255), upper(p.last_name))
		,othernames		= upper(convert(varchar(255), isnull(p.first_name + ', ' + P.Middle_Name,p.first_name)))
		,sex			= (select description from gender where gender_id = p.gender_id)
		,dob			= p.birth_dt
		,age			= datediff(year,p.birth_dt, getdate())
		,foldernum		= convert(varchar(100),p.folder_no)
		,firstvisit		= a.start_dt
		,secondvisit	= a.End_Dt
		,duration		= (case when datediff(day,a.start_dt, a.end_dt) = 0 then 1 else datediff(day,a.start_dt, a.end_dt) end)
		,outcome		= convert(varchar(100), o.description)
		,tgdrg			= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = 	dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)				
							)
							
		,tipd			= (select dbo.Branch_Service_Cost(1,service_id,5,getdate())
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)
		,topd			= 0
		,tinv			= 0
		,tpharm			= a.Amt_Prod_Accreditor
		,ttotal			= a.Amt_Accreditor

		,opdgdrg		= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)					
							)

		,opddes			= (select convert(varchar(100),Description) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)

		,opdtarrif		= (select dbo.Branch_Service_Cost(1,service_id,5,getdate())
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)

		,spcode			= (
							select convert(varchar(4),code) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)
		,spdesc			= (select convert(varchar(50),svc.Description) 
							from Service_List svl, Service_Category svc 
							where svl.Category_ID = svc.category_id 
							and svl.Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)
	from attendance a
	,facility f
	,facility_types t
	,Facility_Branches b
	,patient_cards c
	,patients p
	,accreditors ac
	,Outcome o
	,Attendance_Types at
	where a.origin_branch_id = b.branch_id
	and a.accreditor_id = ac.accreditor_id
	and b.facility_id = f.facility_id
	and b.types_id = t.types_id
	and a.card_id = c.card_id
	and c.patient_id = p.patient_id
	and a.Outcome_ID = o.Outcome_ID
	and a.Attendance_Type_ID = at.Attendance_Type_ID
	and a.billing_module_id = 2
	and a.Start_Dt < CONVERT(date, GETDATE())
	and a.OPD_IPD_ID = 2
	and a.attendance_id  not in (select attendance_id from NHISClaims..Attendance)
	and a.Status_ID = 1
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inpatients_correct_dates =====

CREATE proc sp_inpatients_correct_dates
as
begin
	begin try
		update Attendance_Status set Allow_Update = 1 where Status_ID = 1

		update attendance set 
			End_Dt = dateadd(day,2,start_dt)
		where billing_module_id = 2
		and Start_Dt < CONVERT(date, GETDATE())
		and datediff(day,start_dt, end_dt)  < 2
		and OPD_IPD_ID = 2
		and attendance_id  not in (select attendance_id from NHISClaims..Attendance)
		and attendance_id  not in (select attendance_id from NHISClaims..DeletedAttendance)
		and attendance_id  not in (select attendance_id from outcome_log where outcome_id = 3)
		and Status_ID = 1

		update Attendance_Status set Allow_Update = 0 where Status_ID = 1
	end try
	begin catch
		update Attendance_Status set Allow_Update = 0 where Status_ID = 1
	end catch
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inpatients_export =====


CREATE proc  [dbo].[sp_inpatients_export]
as
begin

	declare @presc table(ClaimID varchar(50)
						,[date] date
						,code varchar(300)
						,description varchar(200)
						,quantity int
						,unitcost decimal(20,6)
						,totalcost decimal(20,6)
						,dosage varchar(300)
						,request_id numeric(30) primary key)

---------- Extract Attendance ----------------------------
	insert into nhisclaims..Attendance
	(
	 claimid
	,verifycode
	,claimdate
	,district		
	,facility		
	,facid			
	,insnum			
	,surname		
	,othernames		
	,sex			
	,dob			
	,age			
	,foldernum		
	,opd			
	,ipd			
	,diagnostic		
	,pharmacy		
	,allinc			
	,unbundled		
	,firstvisit		
	,secondvisit	
	,thirdvisit		
	,fourthvisit	
	,duration		
	,outcome		
	,typeofattend	
	,factype		
	,scheme			
	,attendno	
	,tgdrg			
	,tipd			
	,topd			
	,tinv			
	,tpharm			
	,ttotal			
	,opdgdrg		
	,opddes			
	,opdtarrif		
	,spcode			
	,spdesc			
	,cstatus
	,accreditor_id
	,opd_ipd_id
	,attendance_id
	,phys_id
	,copyflag	
	)
	select
		 claimid		= convert(varchar(50), a.attendance_id) + 'N'
		,verify_code	= isnull(a.verify_code, 'XXX' + convert(varchar(50), a.attendance_id)+ 'XXX')
		,claimdate		= a.end_dt
		,district		= 'TECHIMAN MUNICIPAL'
		,facility		= 'OPOKU AGYEMAN HOSPITAL'
		,facid			= 'OAH'
		,insnum			= convert(varchar(255), c.card_no)
		,surname		= convert(varchar(255), upper(p.last_name))
		,othernames		= upper(convert(varchar(255), isnull(p.first_name + ', ' + P.Middle_Name,p.first_name)))
		,sex			= (select description from gender where gender_id = p.gender_id)
		,dob			= p.birth_dt
		,age			= datediff(year,p.birth_dt, getdate())
		,foldernum		= convert(varchar(100),p.folder_no)
		,opd			= (case a.opd_ipd_id when 1 then '-1' else '0' end)
		,ipd			= (case a.opd_ipd_id when 2 then '-1' else '0' end)
		,diagnostic		= (case a.diagnostic when 0 then '0' else '-1' end)
		,pharmacy		= (case a.pharmacy when 0 then '0' else '-1' end)
		,allinc			= (case a.allinc when 0 then '0' else '-1' end)
		,unbundled		= (case a.unbundled when 0 then '0' else '-1' end)
		,firstvisit		= a.start_dt
		,secondvisit	= a.End_Dt
		,thirdvisit		= null
		,fourthvisit	= null
		,duration		= (case when datediff(day,a.start_dt, a.end_dt) = 0 then 1 else datediff(day,a.start_dt, a.end_dt) end)
		,outcome		= convert(varchar(100), o.description)
		,typeofattend	= 'Emergency/Acute Episode'
		,factype		= 'Private District Level'
		,scheme			= 'NATIONAL HEALTH INSURANCE AUTHORITY'
		,attendno		= 1
		,tgdrg			= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = 	dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)				
							)
							
		,tipd			= isnull((select dbo.Branch_Service_Cost(1,service_id,5,getdate())
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							),0)
		,topd			= 0
		,tinv			= 0
		,tpharm			= a.Amt_Prod_Accreditor
		,ttotal			= a.Amt_Accreditor

		,opdgdrg		= (
							select convert(varchar(15),code) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)					
							)

		,opddes			= (select convert(varchar(100),Description) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)

		,opdtarrif		= (select dbo.Branch_Service_Cost(1,service_id,5,getdate())
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)

		,spcode			= (
							select convert(varchar(4),code) 
							from Service_List 
							where Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)
		,spdesc			= (select convert(varchar(50),svc.Description) 
							from Service_List svl, Service_Category svc 
							where svl.Category_ID = svc.category_id 
							and svl.Service_ID = dbo.fn_get_max_nhis_ipd_service_id(a.attendance_id)
							)
		,cstatus		= 'Complete'
		,accreditor_id  = a.Accreditor_ID
		,opd_ipd_id		= a.OPD_IPD_ID
		,attendance_id  = a.attendance_id
		,phys_id		= 23
		,copyflag		= 'Attendance'
	from attendance a
	,facility f
	,facility_types t
	,Facility_Branches b
	,patient_cards c
	,patients p
	,accreditors ac
	,Outcome o
	,Attendance_Types at
	where a.origin_branch_id = b.branch_id
	and a.accreditor_id = ac.accreditor_id
	and b.facility_id = f.facility_id
	and b.types_id = t.types_id
	and a.card_id = c.card_id
	and c.patient_id = p.patient_id
	and a.Outcome_ID = o.Outcome_ID
	and a.Attendance_Type_ID = at.Attendance_Type_ID
	and a.billing_module_id = 2
	and a.Start_Dt < CONVERT(date, GETDATE())
	and a.OPD_IPD_ID = 2
	and a.Status_ID = 1
	and a.attendance_id  not in (select attendance_id from NHISClaims..Attendance)
	and a.attendance_id  not in (select attendance_id from NHISClaims..DeletedAttendance)
		
	update NHISClaims..attendance set
		ttotal = isnull(tipd,0) + isnull(TPharm,0)
	where copyflag = 'Attendance'

	update NHISClaims..attendance set 
		 DischargeDate = isnull(ClaimDate, CONVERT(date,getdate()))
		,Duration = datediff(day, FirstVisit, isnull(ClaimDate, CONVERT(date,getdate())))
	where copyflag = 'Attendance'
	and DischargeDate is null

---------------Extract Diagnosis \ Non Detension Diagnosis--------------------------------------------------
	insert into nhisclaims..Diagnosis(ClaimID,gdrg,icd,description,catering, amount,FacType)
	select
		claimid			= convert(varchar(50), att.attendance_id) + 'N'		 
		,gdrg			= s.Code
		,icd			= d.Code
		,Description	= d.Name 
		,catering		= 'Catering'
		,amt			= dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt)
		,FacType		= 'Tarrif'
	from Attendance_Diagnosis	ad
		,attendance				att
		,Diagnosis_List			d
		,Service_List			s
	where ad.Attendance_ID = att.Attendance_ID
	and ad.Diagnosis_ID = d.Diagnosis_ID
	and d.Service_ID = s.Service_ID
	and att.Attendance_ID in (select attendance_id from NHISClaims..Attendance where copyflag = 'Attendance')
	--and att.Attendance_ID not in (select attendance_id from outcome_log where outcome_id = 3)
	and att.Attendance_ID in (select attendance_id from outcome_log where outcome_id = 2)

	order by att.Attendance_ID asc, dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt) desc

---------------Extract Diagnosis \ Detension Diagnosis--------------------------------------------------
	insert into nhisclaims..Diagnosis(ClaimID,gdrg,icd,description,catering, amount,FacType)
	select
		claimid			= convert(varchar(50), att.attendance_id) + 'N'		 
		,gdrg			= (case when datediff(year,p.Birth_Dt, att.Start_Dt) < 12 then 'ZOOM02C' else 'ZOOM02A' end)
		,icd			= d.Code
		,Description	= d.Name 
		,catering		= 'Catering'
		,amt			= dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt)
		,FacType		= 'Tarrif'
	from Attendance_Diagnosis	ad
		,attendance				att
		,Diagnosis_List			d
		,Service_List			s
		,Patients				p
	where ad.Attendance_ID = att.Attendance_ID
	and att.Patient_ID = p.Patient_ID
	and ad.Diagnosis_ID = d.Diagnosis_ID
	and d.Service_ID = s.Service_ID
	and att.Attendance_ID in (select attendance_id from NHISClaims..Attendance where copyflag = 'Attendance')
	and att.Attendance_ID in (select attendance_id from outcome_log where outcome_id = 3)
	order by att.Attendance_ID asc, dbo.Branch_Service_Cost(1,s.service_id,5,ad.diagnosis_dt) desc


---------------Extract Investigations---------------------
	insert into NHISClaims..Investigations(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 2
	and av.payer      = 'A'
	--and av.Amt > 0
	and att.Attendance_ID in (select attendance_id 
								from NHISClaims..Attendance 
								where copyflag = 'Attendance')


---------------Extract Procedures---------------------
	insert into NHISClaims..procedures(ClaimID,[date],gdrg,description,catering, amount, FacType)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= av.Service_Dt
		,gdrg			= s.Code
		,Description	= s.Description
		,catering		= (case att.opd_ipd_id when 2 then 'Catering' else 'NonCatering' end)
		,amount			= av.Amt
		,FacType		= 'Tarrif'
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 3
	and av.payer      = 'A'
	and att.Attendance_ID in (select attendance_id 
								from NHISClaims..Attendance 
								where copyflag = 'Attendance')


---------------Extract Drugs---------------------
	insert into NHISClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= prd.Issue_Dt
		,Code			= pty.Code
		,Description	= convert(varchar(200),pty.Name)
		,quantity		= sum(prd.Qty)
		,unitcost		= sum(prd.Unit_Amt)
		,totalcost		= sum(prd.Net_Amt)
		,dosage			= isnull(prd.usage, '**********')
	from Item_Tran_Details_2 prd
	,Attendance				 att
	,Invoice_Items			 inv
	,Product_Packages		 pkg
	,Product_Types			 pty
	where prd.Invoice_Item_ID	= inv.Invoice_Item_ID
	and inv.Product_Package_ID	= pkg.Product_Package_ID
	and pkg.Product_Type_ID		= pty.Product_Type_ID
	and prd.Tran_Log_ID			= att.Tran_Log_ID
	and pty.Product_Type_ID not in (select Product_Type_ID 
									from Product_Types 
									where Name like 'Arteme%Inject%'
									or Name like '%Tramadol%'
									or Name like '%lidocain%'
									or Name like '%snake%')

	and dbo.get_attendance_item_payer(att.attendance_id, pkg.Product_Type_ID) = 'A'
	and att.Attendance_ID in (select attendance_id 
								from NHISClaims..Attendance 
								where copyflag = 'Attendance')
	group by 
			 att.Attendance_ID
			,convert(varchar(50), att.attendance_id) + 'N'
			,prd.Issue_Dt, pty.Code
			,convert(varchar(200),pty.Name)
			,isnull(prd.usage, '**********')


	insert into @presc
	select
			 ClaimID		= convert(varchar(50), at.attendance_id) + 'N'
			,[date]			= ar.request_date
			,Code			= pd.Code
			,Description	= convert(varchar(200),pd.Name)
			,quantity		= 0
			,unitcost		= dbo.fn_branch_product_tariff(1,2,pp.product_package_id,ar.request_date)
			,totalcost		= 0
			,dosage			= isnull(ar.dosage, '**********')
			,request_id		= ar.request_id
	from attendance_product_requests ar
	,attendance at
	,Product_Packages pp
	,Product_Types pt
	,products pd
	where ar.attendance_id		= at.Attendance_ID
	and ar.product_package_id	= pp.Product_Package_ID 
	and pp.Product_Type_ID		= pt.Product_Type_ID
	and pt.Product_ID			= pd.Product_ID
	and pt.Product_Type_ID not in (select Product_Type_ID 
									from Product_Types 
									where Name like 'Arteme%Inject%'
									or Name like '%Tramadol%'
									or Name like '%lidocain%'
									or Name like '%snake%')

	and at.Attendance_ID in (select attendance_id 
									from NHISClaims..Attendance 
									where copyflag = 'Attendance')

	insert into NHISClaims..[Medicines Claimed](ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage)
	select
		ClaimID,[date],code,description,quantity,unitcost,totalcost,dosage
	from @presc
	where request_id not in
	(select p.request_id 
		from NHISClaims..[Medicines Claimed] c, @presc p
		where c.ClaimID = p.ClaimID
		and c.[Date] = p.[date]
		and c.Code = p.code)


	update NHISClaims..Attendance set 
		copyflag = 'Lookups'
	where copyflag = 'Attendance'

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inpatients_view =====
CREATE proc [dbo].[sp_inpatients_view]
(@ward_id		int		 = 0
,@outcome_id	smallint = 0
,@date_opt_id	tinyint	 = 0
,@begin_dt		date
,@end_dt		date
,@search		varchar(50) = '')
as
begin
	declare 
		@today date = convert(date, getdate())

	select
		 attendance_id	= a.Attendance_ID
		,patient_id		= p.Patient_ID
		,StartDate		= dbo.format$(a.start_dt, 'dd/MMM/yy')
		,FolderNo		= p.Folder_No
		,Patient		= p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name + ' - ' + g.Description + ', ' + dbo.get_age(p.Birth_Dt,getdate())
		,Ward			= w.name
		,Duration		= dbo.get_period(a.start_dt, (case when O.io = 'I' then @today else a.End_Dt end)) 
							+ ' (' +  convert(varchar(4), b.name) + ')'
		,EndDate		= dbo.format$((case when O.io = 'I' then @today else a.End_Dt end), 'dd/MMM/yy')
		,Status			= dbo.fn_attendance_outcome_desc(a.attendance_id)
		,btnHistory		= convert(sysname,'History')
		,btnAction		= convert(sysname,'Action')
	from Patients p, Gender g
	, attendance a, wards w,  Outcome o, Billing_Modules b
	where p.Gender_ID = g.Gender_ID
	and p.Patient_ID = a.Patient_ID
	and a.ward_id  = w.ward_id
	and a.Outcome_ID = o.Outcome_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.OPD_IPD_ID = 2
	and (case @ward_id when 0 then 0 else w.ward_id end) = @ward_id
	and (case @outcome_id when 0 then 0 else o.Outcome_ID end) = @outcome_id
	and (case @date_opt_id
			when 0 then @begin_dt
			when 1 then a.Start_Dt
			when 2 then (case when O.io = 'I' then @today else a.End_Dt end)
			end) between @begin_dt and @end_dt
	and ((p.Folder_No like  '%' + @search + '%')
		or (p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name like  '%' + @search + '%'))
	order by a.Start_Dt desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inpatients_view_dateoptions =====

create proc sp_inpatients_view_dateoptions
as
begin
	select
		 date_opt_id 
		,description
		,showdates
	from inpatient_date_opt
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inpatients_view_outcomes =====

create proc sp_inpatients_view_outcomes
as
begin
	select
		 outcome_id 
		,description = convert(sysname, '< Any Outcome >' )
	from Outcome
	where Outcome_ID = 0
	union all
		select
		 outcome_id 
		,description = convert(sysname, Description )
	from Outcome
	where Outcome_ID != 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inpatients_view_wards =====

CREATE proc sp_inpatients_view_wards
as
begin
	select
		 ward_id
		,description = name 
	from wards
	where ward_id ! = 0
		union all
	select
		 ward_id
		,description = '< Any Ward >' 
	from wards
	where ward_id  = 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_insert_request =====
CREATE proc [dbo].[sp_insert_request]
(@supply_warehouse_id int
, @request_date date
, @request_time time
, @request_id int output
, @error_id int output)
as
begin
	insert into requests(supply_warehouse_id, request_date,request_time)
	values(@supply_warehouse_id, @request_date, @request_time)
	
	set @error_id = @@ERROR
	
	if (@@ERROR = 0)
	begin
		set @request_id = SCOPE_IDENTITY()
		return
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_insert_request_detail =====

CREATE proc [dbo].[sp_insert_request_detail]
(@request_id int, @product_package_id int, @qty int = 1)
as
begin
	insert into request_details(request_id, product_package_id, request_qty)
	values(@request_id, @product_package_id, @qty)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_product_category_view =====
create proc sp_inventory_product_category_view
as
begin
	select 
		 category_id = c.Category_ID
		,description = c.Name
	from Product_Category c
	order by 1 asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_product_inventory_status_view =====

CREATE proc sp_inventory_product_inventory_status_view
as
begin
	select status_id =convert(varchar(50),'All'), description = convert(varchar(50),'Show All Items')
	union all
	select status_id =convert(varchar(50),'Stocked'), description = convert(varchar(50),'Show Stocked Items')
	union all
	select status_id =convert(varchar(50),'Finished'), description = convert(varchar(50),'Show Finished Items')
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_add =====
create proc sp_inventory_request_add
(@supply_warehouse_id int =  0
, @request_id bigint =0 out
, @error_number int = 0 out
, @error_message sysname = null out)
as
begin

	declare @count int = 0

	select 
		@error_message = ''
	   ,@error_number = 0
	
	if (@supply_warehouse_id = 0)
	begin
		select top 1
			@supply_warehouse_id =  WareHouse_ID
		from WareHouses
		where WareHouse_ID != dbo.My_WareHouse_ID()
	end
	
	select 
		@count = count(1)
	from WareHouses
	where WareHouse_ID != dbo.My_WareHouse_ID()
	and WareHouse_ID = @supply_warehouse_id

	if (@count = 0)
	begin
		select @error_message = 'Invalid Supplier Warehouse', @error_number = -1
		return @error_number
	end

	begin try
		insert into requests(supply_warehouse_id) values(@supply_warehouse_id)
		select @request_id = scope_identity()
	end try
	begin catch
		select @error_message = error_message(), @error_number = error_number()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_archive_update =====
create proc sp_inventory_request_archive_update
(
	 @request_id	bigint
	,@archived		bit = 1
	,@error_number	int = 0 out
	,@error_message sysname = null out
)
as
begin
	select @error_message = 'Successful', @error_number = 0
	begin try
		update requests set archived = @archived
		where request_id = @request_id
	end try
	begin catch
		select @error_message = error_message(), @error_number = error_number()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_detail_add =====
create proc sp_inventory_request_detail_add
(@request_id bigint, @product_package_id int, @qty int = 1,@detail_id numeric(30,0) = 0 out
,@error_number int = 0 out, @error_message sysname = null out)
as
begin
	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		insert into request_details(request_id,product_package_id, qty) values (@request_id,@product_package_id,@qty)
		select @detail_id =  scope_identity()
	end try
	begin catch
		select @error_message = error_message(), @error_number= error_number()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_detail_delete =====

create proc sp_inventory_request_detail_delete
(@detail_id numeric(30,0),@error_number int = 0 out, @error_message sysname = null out)
as
begin
	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		delete from request_details
		where detail_id = @detail_id
	end try
	begin catch
		select @error_message = error_message(), @error_number= error_number()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_detail_update =====

create proc sp_inventory_request_detail_update
(@detail_id numeric(30,0), @qty int = 1
,@error_number int = 0 out, @error_message sysname = null out)
as
begin
	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update request_details set qty = @qty
		where detail_id = @detail_id
	end try
	begin catch
		select @error_message = error_message(), @error_number= error_number()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_process =====

CREATE proc [dbo].[sp_inventory_request_process]
(@request_id bigint, @error_number int = 0 out, @error_message sysname = '' out)
as
begin
	declare 
		 @req_warehouse_id		int
		,@sup_warehouse_id		int
		,@req_tran_log_id		bigint
		,@sup_tran_log_id		bigint
		,@count					int
		,@supply_id				numeric(30,0)
		,@req_detail_log_id		bigint
		,@sup_detail_log_id		bigint
		,@check					bit
		,@status_id				tinyint


	select
		@check =  convert(bit, count(1))
	from request_processed
	where request_id = @request_id


	if(@check ! = 0)
	begin
		select @error_number = -1, @error_message = 'Request Already Processed'
		return @error_number
	end

	select
		 @req_warehouse_id = r.request_warehouse_id
		,@sup_warehouse_id = r.supply_warehouse_id
		,@req_tran_log_id = r.request_tran_log_id
		,@sup_tran_log_id = r.supply_tran_log_id
		,@status_id		 = r.status_id
	from requests r
	where request_id = @request_id


	if(@status_id ! = 1)
	begin
		select @error_number = -2, @error_message = 'Invalid Processing Status'
		return @error_number
	end

	begin tran trans
	
		begin try

			update request_supply set 
			 qty_left = dbo.fn_inventory_batch_get_qty_left(invoice_item_id, @sup_warehouse_id)
			,request_id = @request_id
			where post_flag = 'N'
			and supply_id in (select 
									s.supply_id
								 from request_supply s, request_details d
								 where s.detail_id = d.detail_id
								 and d.request_id = @request_id)

			update request_supply set 
				qty_posted = (case when qty <= qty_left then qty else qty_left end)
			where post_flag = 'N'
			and request_id = @request_id

			update request_supply set post_flag = 'Y'
			where post_flag = 'N'
			and qty_posted = 0
			and request_id = @request_id


			insert into Item_Detail_Log (Tran_Log_ID, Origin_ID, Remarks, WareHouse_ID)
										select r.supply_tran_log_id, s.supply_id,'Requistion Supply', r.supply_warehouse_id
										from request_supply s, requests r
										where s.request_id = r.request_id
										and r.request_id = @request_id
										and s.post_flag = 'N'

				
				update request_supply set 
					supply_detail_log_id = l.Detail_Log_ID
				from request_supply s, Item_Detail_Log l, requests r
				where s.request_id = r.request_id
				and r.supply_tran_log_id = l.Tran_Log_ID
				and l.WareHouse_ID = r.supply_warehouse_id
				and s.supply_id	= l.Origin_ID
				and r.request_id = @request_id
				and s.post_flag = 'N'

				insert into Item_Detail_Log(Tran_Log_ID, Origin_ID, Remarks, WareHouse_ID)
											select r.request_tran_log_id, s.supply_id,'Requistion Receipt',r.request_warehouse_id
											from request_supply s, requests r
											where s.request_id = r.request_id
											and r.request_id = @request_id
											and s.post_flag = 'N'
											
				update request_supply set 
					request_detail_log_id = l.Detail_Log_ID
				from request_supply s, Item_Detail_Log l, requests r
				where s.request_id = r.request_id
				and r.request_tran_log_id = l.Tran_Log_ID
				and l.WareHouse_ID = r.request_warehouse_id
				and s.supply_id = l.Origin_ID
				and r.request_id = @request_id
				and s.post_flag = 'N'


				insert into Item_Tran_Details(Tran_Log_ID,Detail_Log_ID,Invoice_Item_ID,Qty,WareHouse_ID) 
											 select 
												r.supply_tran_log_id, s.supply_detail_log_id, invoice_item_id, qty_posted, r.supply_warehouse_id
											 from request_supply s, requests r
											 where s.request_id =  r.request_id
											 and r.request_id = @request_id
											 and s.post_flag = 'N'

				insert into Item_Tran_Details(Tran_Log_ID,Detail_Log_ID,Invoice_Item_ID,Qty,WareHouse_ID) 
											 select 
												r.request_tran_log_id,s.request_detail_log_id, invoice_item_id, qty_posted, r.request_warehouse_id
											 from request_supply s, requests r
											 where s.request_id =  r.request_id
											 and r.request_id = @request_id
											 and s.post_flag = 'N'

				update request_supply set 
					post_flag = 'Y' 
				where request_id = @request_id
				and post_flag = 'N'
				
				insert into request_processed(request_id) values (@request_id)
				
		end try
		begin catch
			select @error_number = error_number(), @error_message = error_message()
			rollback tran trans
			return @error_number
		end catch

	commit tran trans
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_process_Repair =====
CREATE proc sp_inventory_request_process_Repair
(@request_id bigint, @error_number int = 0 out, @error_message varchar(5000) = '' out)
as
begin
	declare 
		 @req_warehouse_id		int
		,@sup_warehouse_id		int
		,@req_tran_log_id		bigint
		,@sup_tran_log_id		bigint
		,@count					int
		,@supply_id				numeric(30,0)
		,@req_detail_log_id		bigint
		,@sup_detail_log_id		bigint
		,@check					bit
		,@status_id				tinyint


	select
		@check =  convert(bit, count(1))
	from request_processed
	where request_id = @request_id


	--if(@check ! = 0)
	--begin
	--	select @error_number = -1, @error_message = 'Request Already Processed'
	--	return @error_number
	--end

	select
		 @req_warehouse_id = r.request_warehouse_id
		,@sup_warehouse_id = r.supply_warehouse_id
		,@req_tran_log_id = r.request_tran_log_id
		,@sup_tran_log_id = r.supply_tran_log_id
		,@status_id		 = r.status_id
	from requests r
	where request_id = @request_id


	--if(@status_id ! = 1)
	--begin
	--	select @error_number = -2, @error_message = 'Invalid Processing Status'
	--	return @error_number
	--end

	begin tran trans
	
		begin try

			update request_supply set 
			 qty_left = dbo.fn_inventory_batch_get_qty_left(invoice_item_id, @sup_warehouse_id)
			,request_id = @request_id
			where post_flag = 'N'
			and supply_id in (select 
									s.supply_id
								 from request_supply s, request_details d
								 where s.detail_id = d.detail_id
								 and d.request_id = @request_id)

			update request_supply set 
				qty_posted = (case when qty <= qty_left then qty else qty_left end)
			where post_flag = 'N'
			and request_id = @request_id

			update request_supply set post_flag = 'Y'
			where post_flag = 'N'
			and qty_posted = 0
			and request_id = @request_id


			insert into Item_Detail_Log (Tran_Log_ID, Origin_ID, Remarks, WareHouse_ID)
										select r.supply_tran_log_id, s.supply_id,'Requistion Supply', r.supply_warehouse_id
										from request_supply s, requests r
										where s.request_id = r.request_id
										and r.request_id = @request_id
										and s.post_flag = 'N'

				
				update request_supply set 
					supply_detail_log_id = l.Detail_Log_ID
				from request_supply s, Item_Detail_Log l, requests r
				where s.request_id = r.request_id
				and r.supply_tran_log_id = l.Tran_Log_ID
				and l.WareHouse_ID = r.supply_warehouse_id
				and s.supply_id	= l.Origin_ID
				and r.request_id = @request_id
				and s.post_flag = 'N'

				insert into Item_Detail_Log(Tran_Log_ID, Origin_ID, Remarks, WareHouse_ID)
											select r.request_tran_log_id, s.supply_id,'Requistion Receipt',r.request_warehouse_id
											from request_supply s, requests r
											where s.request_id = r.request_id
											and r.request_id = @request_id
											and s.post_flag = 'N'
											
				update request_supply set 
					request_detail_log_id = l.Detail_Log_ID
				from request_supply s, Item_Detail_Log l, requests r
				where s.request_id = r.request_id
				and r.request_tran_log_id = l.Tran_Log_ID
				and l.WareHouse_ID = r.request_warehouse_id
				and s.supply_id = l.Origin_ID
				and r.request_id = @request_id
				and s.post_flag = 'N'


				insert into Item_Tran_Details(Tran_Log_ID,Detail_Log_ID,Invoice_Item_ID,Qty,WareHouse_ID) 
											 select 
												r.supply_tran_log_id, s.supply_detail_log_id, invoice_item_id, qty_posted, r.supply_warehouse_id
											 from request_supply s, requests r
											 where s.request_id =  r.request_id
											 and r.request_id = @request_id
											 and s.post_flag = 'N'

				insert into Item_Tran_Details(Tran_Log_ID,Detail_Log_ID,Invoice_Item_ID,Qty,WareHouse_ID) 
											 select 
												r.request_tran_log_id,s.request_detail_log_id, invoice_item_id, qty_posted, r.request_warehouse_id
											 from request_supply s, requests r
											 where s.request_id =  r.request_id
											 and r.request_id = @request_id
											 and s.post_flag = 'N'

				update request_supply set 
					post_flag = 'Y' 
				where request_id = @request_id
				and post_flag = 'N'
				
				insert into request_processed(request_id) values (@request_id)
				
		end try
		begin catch
			select @error_number = error_number(), @error_message = error_message()
			rollback tran trans
			return @error_number
		end catch

	commit tran trans
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_process_run_job =====

create proc sp_inventory_request_process_run_job
(@error_message sysname = '' out, @error_number int = 0 out)
as
begin
	begin try
		exec msdb.dbo.sp_start_job 'job_sp_request_process_all'
		select @error_message = '', @error_number = 0
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_status_log_view =====
CREATE proc sp_inventory_request_status_log_view
(@request_id bigint)
as
begin
	select 
		 LogID		= sl.log_id
		,logDate	= dbo.format$(created_date,'DD-MMM-yy hh:mm tt')
		,logUser	= sl.created_user
		,Activity	= rs.log_desc
		,Warehouse	=  w.Name
		,Description = convert(varchar(500), dbo.format$(created_date,'DD-MMM-yy hh:mm tt') + '   ' + sl.created_user + '  ' + rs.log_desc + '   at  ' + w.Name)
	from request_status_log sl, request_status rs, WareHouses w
	where sl.status_id = rs.status_id
	and sl.warehouse_id = w.WareHouse_ID
	and sl.request_id = @request_id
	order by sl.log_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_status_update =====
CREATE proc sp_inventory_request_status_update
(
	 @request_id	bigint
	,@status_id		tinyint
	,@error_number	int = 0 out
	,@error_message sysname = null out
)
as
begin
	select @error_message = 'Successful', @error_number = 0
	begin try
		update requests set status_id = @status_id where request_id = @request_id

		if (@status_id = 3)
		begin
			update requests set status_id = 4 where request_id = @request_id
		end

		if (@status_id = 5)
		begin
			update requests set status_id = 1 where request_id = @request_id
		end

	end try
	begin catch
		select @error_message = error_message(), @error_number = error_number()
	end catch

	--if ((@error_number = 0) and (@status_id = 1))
	--begin
	--	exec sp_inventory_request_process_run_job
	--end

	exec sp_request_process_all

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_supply_add =====
create proc sp_inventory_request_supply_add
 (
  @option varchar(20) = 'Request', @data_id numeric(30,0) = 0
 ,@invoice_item_id bigint, @qty int = 1
 ,@supply_id numeric(30,0) = 0 out
 ,@error_number int = 0 out, @error_message sysname = null out)
as
begin
	declare @detail_id numeric(30,0) = 0

	select @error_number = 0, @error_message = 'Successful !!'

	if (@option = 'Detail')
	begin
		set @detail_id = @data_id
	end

	
	if (@option = 'Request')
	begin
		select top 1
			@detail_id = rd.detail_id
		from request_details rd, Invoice_Items ii
		where rd.product_package_id = ii.Product_Package_ID
		and ii.Invoice_Item_ID = @invoice_item_id
		and rd.request_id = @data_id
	end

	begin try
		insert into request_supply(detail_id,invoice_item_id, qty) values 
								 (@detail_id,@invoice_item_id,@qty)
		select @supply_id =  scope_identity()
	end try
	begin catch
		select @error_message = error_message(), @error_number= error_number()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_supply_all =====

CREATE proc [dbo].[sp_inventory_request_supply_all]
( @request_id  bigint, @error_number int = 0 out, @error_message sysname = null out)
as
begin
	declare 
		 @count					int = 0
		,@detail_id				numeric(30,0)
		,@product_package_id	int
		,@qty_sup				int = 0
		,@qty_avl				int = 0
		,@qty_req				int = 0
		,@inv_bal				int = 0
		,@supplier_warehouse_id int
		,@invoice_item_id		bigint
	
	declare @tbl table(detail_id numeric(30,0) not null primary key, product_package_id int not null , qty_req int not null, qty_avl int not null)
	declare @inv table(invoice_item_id bigint not null primary key, product_package_id int not null, qty int not null)
	declare @sup table(detail_id numeric(30) not null ,invoice_item_id bigint not null, qty int not null, unique(detail_id,invoice_item_id))

	select 
		 @error_number = 0
		,@error_message = 'Successful !!'
		,@supplier_warehouse_id = supply_warehouse_id
	from requests
	where request_id = @request_id

	insert into @tbl(detail_id, product_package_id, qty_req, qty_avl)
	select 
		detail_id, product_package_id, qty_req = d.qty
		,qty_avl = dbo.fn_inventory_product_get_qty_left(d.product_package_id, @supplier_warehouse_id)
	from request_details d
	where  d.request_id = @request_id
	and d.detail_id not in 
	(select ds.detail_id
	from request_details ds, request_supply rs 
	where ds.detail_id = rs.detail_id 
	and ds.request_id = @request_id)
	and d.product_package_id in 
	(select ibd.product_package_id
		from inventory_batch_display ibd, request_details  ird
	where ibd.product_package_id = ird.product_package_id
	and ibd.warehouse_id = @supplier_warehouse_id
	and ird.request_id = @request_id
	and ibd.qty > 0
	)

	if not exists(select 1 from @tbl)
	begin
		return 0
	end


	insert into @inv(invoice_item_id, product_package_id, qty)
	select ibd.invoice_item_id, ibd.product_package_id, ibd.qty
		from inventory_batch_display ibd, request_details  ird
	where ibd.product_package_id = ird.product_package_id
	and ibd.warehouse_id = @supplier_warehouse_id
	and ird.request_id = @request_id
	and ibd.qty > 0
	and ird.detail_id not in 
	(select ds.detail_id
	from request_details ds, request_supply rs 
	where ds.detail_id = rs.detail_id 
	and ds.request_id = @request_id)

	select @count = count(1) from @tbl

	while @count > 0
	begin
		select top 1
			 @detail_id = t.detail_id
			,@product_package_id = t.product_package_id
			,@qty_req = t.qty_req
			,@qty_avl = t.qty_avl
			,@qty_sup = 0
		from @tbl t

		
		if (@qty_req > @qty_avl)
		begin
			set @qty_req = @qty_avl
		end	
		
		
			while @qty_req > 0
			begin
				select top 1
					 @invoice_item_id = invoice_item_id
					,@inv_bal = qty
				 from @inv
				 where product_package_id = @product_package_id
				
				if (@qty_req <= @inv_bal)
				begin
					insert into @sup(detail_id,invoice_item_id, qty)
					select @detail_id, @invoice_item_id, @qty_req
					set @qty_sup = @qty_req			
				end

				if (@qty_req > @inv_bal)
				begin
					insert into @sup(detail_id,invoice_item_id, qty)
					select @detail_id, @invoice_item_id, @inv_bal
					set @qty_sup = @inv_bal			
				end		
				
				delete from @inv where invoice_item_id = @invoice_item_id			
				set @qty_req = @qty_req - @qty_sup
			end

		delete from @tbl where detail_id = @detail_id
		select @count = count(1) from @tbl

	end

	insert into request_supply(detail_id,invoice_item_id, qty)
	select detail_id,invoice_item_id, qty from @sup

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_supply_available =====

CREATE proc sp_inventory_request_supply_available
(@option varchar(20) = 'Request', @data_id numeric(30,0) = 0, @search varchar(50) = '')
as
begin
	if (@option = 'Request')
	begin
		select top 50
			 invoice_item_id	= d.invoice_item_id
			,Description		= pt.name
			,IssueSize			= p.description
			,QtyLeft			= dbo.format_qty(d.qty)
			,QtyReqired			= dbo.format_qty(rd.qty)
			,Amount				= dbo.format_money(d.amt,0)
			,ExpiryDate			= dbo.format_datetime(iv.expiry_dt, 'dd-mmm-yyyy')
			,BatchNo			= iv.part_no
			,InvoiceNo			= v.invoice_no
			,BtnAddItem			= 'Supply'
		from inventory_batch_display d, invoice_items iv, invoice v
		, product_packages pp, product_types pt, packages p, request_details rd
		where d.invoice_item_id = iv.invoice_item_id
		and iv.invoice_id = v.invoice_id
		and d.product_package_id = pp.product_package_id
		and pp.Product_Package_ID = rd.product_package_id
		and pp.product_type_id = pt.product_type_id
		and pp.package_id = p.package_id
		and rd.request_id = @data_id
		and d.qty > 0
		and d.warehouse_id in (select 
								qr.supply_warehouse_id 
								from requests qr 
								where qr.request_id = @data_id)

		and d.invoice_item_id not in 
									 (select rs.invoice_item_id  
										from request_supply rs, request_details rd
									 where rs.detail_id = rd.detail_id
									 and rd.request_id	= @data_id)

		and pt.name like '%'+ @search + '%'
	end

	if (@option = 'Detail')
	begin
		select top 50
			 invoice_item_id	= d.invoice_item_id
			,Description		= pt.name
			,IssueSize			= p.description
			,QtyLeft			= dbo.format_qty(d.qty)
			,QtyReqired			= dbo.format_qty(rd.qty)
			,Amount				= dbo.format_money(d.amt,0)
			,ExpiryDate			= dbo.format_datetime(expiry_dt, 'dd-mmm-yyyy')
			,BatchNo			= iv.part_no
			,InvoiceNo			= v.invoice_no
			,BtnAddItem			= 'Supply'
		from inventory_batch_display d, invoice_items iv, invoice v, request_details rd
		, product_packages pp, product_types pt, packages p
		where d.invoice_item_id = iv.invoice_item_id
		and iv.invoice_id = v.invoice_id
		and d.product_package_id = pp.product_package_id
		and pp.Product_Package_ID = rd.product_package_id
		and pp.product_type_id = pt.product_type_id
		and pp.package_id = p.package_id
		and rd.detail_id = @data_id
		and d.qty > 0
		and d.warehouse_id in (select qr.supply_warehouse_id  
								from request_details qd, requests qr 
								where qr.request_id = qd.request_id  
								and qd.detail_id = @data_id)

		and d.invoice_item_id not in (select invoice_item_id  
									   from request_supply 
									   where detail_id = @data_id)
		and pt.name like '%'+ @search + '%'
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_supply_delete =====

create proc sp_inventory_request_supply_delete
 (@supply_id numeric(30,0),@error_number int = 0 out, @error_message sysname = null out)
as
begin
	select @error_number = 0, @error_message = 'Successful !!'
	begin try
		delete from request_supply where supply_id = @supply_id
	end try
	begin catch
		select @error_message = error_message(), @error_number= error_number()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_supply_update =====
create proc sp_inventory_request_supply_update
 (@supply_id numeric(30,0), @qty int = 1
 ,@error_number int = 0 out, @error_message sysname = null out)
as
begin
	select @error_number = 0, @error_message = 'Successful !!'
	begin try
		update request_supply set qty = @qty where supply_id = @supply_id
	end try
	begin catch
		select @error_message = error_message(), @error_number= error_number()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_supply_view =====
create proc sp_inventory_request_supply_view
(@option varchar(20) = 'Request', @data_id numeric(30,0) = 0, @search varchar(50) = '')
as
begin
	if (@option = 'Request')
	begin
		select
			 supply_id			= rs.supply_id
			,invoice_item_id	= rs.invoice_item_id
			,Description		= pt.name
			,IssueSize			= p.description
			,QtyInStock			= dbo.Format_Qty(dbo.fn_inventory_batch_get_qty_left(rs.invoice_item_id,default))
			,QtySupply			= dbo.Format_Qty(rs.qty)
			,QtyReqired			= dbo.Format_Qty(rd.qty)
			,ExpiryDate			= dbo.format_datetime(ii.expiry_dt, 'dd-mmm-yyyy')
			,BatchNo			= ii.part_no
			,InvoiceNo			= i.Invoice_No
			,UpdateBtn			= 'ModifyQty'
			,DeleteBtn			= 'Delete'
			,CreatedOn			= rs.created_date
			,CreatedBy			= rs.created_user
		from request_details rd, request_supply rs, Invoice_Items ii, Invoice i
		, Product_Packages pp, Product_Types pt, Packages p
		where rd.detail_id		= rs.detail_id
		and rs.invoice_item_id	= ii.Invoice_Item_ID
		and ii.Invoice_ID		= i.Invoice_ID
		and ii.Product_Package_ID = pp.Product_Package_ID
		and pp.Product_Type_ID	= pt.Product_Type_ID
		and pp.Package_ID		= p.Package_ID
		and rd.request_id		= @data_id
		and pt.name like '%'+ @search + '%'
	end

	if (@option = 'Detail')
	begin
		select
			 supply_id			= rs.supply_id
			,invoice_item_id	= rs.invoice_item_id
			,Description		= pt.name
			,IssueSize			= p.description
			,QtyInStock			= dbo.Format_Qty(dbo.fn_inventory_batch_get_qty_left(rs.invoice_item_id,default))
			,QtySupply			= dbo.Format_Qty(rs.qty)
			,QtyReqired			= dbo.Format_Qty(rd.qty)
			,ExpiryDate			= dbo.format_datetime(ii.expiry_dt, 'dd-mmm-yyyy')
			,BatchNo			= ii.part_no
			,InvoiceNo			= i.Invoice_No
			,UpdateBtn			= 'ModifyQty'
			,DeleteBtn			= 'Delete'
			,CreatedOn			= rs.created_date
			,CreatedBy			= rs.created_user
		from request_details rd, request_supply rs, Invoice_Items ii, Invoice i
		, Product_Packages pp, Product_Types pt, Packages p
		where rd.detail_id		= rs.detail_id
		and rs.invoice_item_id	= ii.Invoice_Item_ID
		and ii.Invoice_ID		= i.Invoice_ID
		and ii.Product_Package_ID = pp.Product_Package_ID
		and pp.Product_Type_ID	= pt.Product_Type_ID
		and pp.Package_ID		= p.Package_ID
		and rd.detail_id		= @data_id
		and pt.name like '%'+ @search + '%'
	end	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_request_warehouses =====

CREATE proc sp_inventory_request_warehouses
as
begin
	select
		 WareHouse_ID
		,Name
	from WareHouses
	where WareHouse_ID !=  dbo.My_WareHouse_ID()
	and Branch_ID = dbo.My_Branch_ID()
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_requests_by_id =====
CREATE proc sp_inventory_requests_by_id
(@request_id bigint)
as
begin

	select 
		 request_id			= r.request_id
		,request_date		= dbo.format$(r.request_date,'dd/MM/yyyy') 
		,description		= convert(varchar(300), 'Request Made By ' + r.request_user + ' From ' + ws.Name + ' To ' + wd.Name)
		,items				= (select dbo.Format_Qty(count(1)) from request_details where request_id = r.request_id)
		,status				= s.description
		,nxt_status_desc	= s.nxt_status_desc
		,rej_status_desc	= s.rej_status_desc
		,nxt_status_id		= s.nxt_status_id
		,rej_status_id		= s.rej_status_id
		,side				= (select code from request_sides where side_id = dbo.fn_inventory_request_get_viewer_side_id(@request_id, default))
		,showdetailaction	= dbo.fn_inventory_request_permit(r.request_id,'update_request')
		,showdetaildelete	= dbo.fn_inventory_request_permit(r.request_id,'update_request')
		,archived			= r.archived
		,showarchive		= dbo.fn_inventory_request_permit(r.request_id,'archive')
		,showadditems		= dbo.fn_inventory_request_permit(r.request_id,'update_request')
		,allownxtbtn		= dbo.fn_inventory_request_permit(r.request_id,'update_status')
		,showsupbtn			= dbo.fn_inventory_request_permit(r.request_id,'update_supply')
	from requests r, request_status s, WareHouses ws, WareHouses wd
	where r.status_id = s.status_id
	and r.request_warehouse_id = ws.WareHouse_ID
	and r.supply_warehouse_id = wd.WareHouse_ID
	and r.request_id = @request_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_view_request_details =====
CREATE proc sp_inventory_view_request_details
(@request_id bigint, @search varchar(50))
as
begin

	select
		 detail_id		= rd.detail_id
		,Description	= pt.Name + ' ' +  pg.Description
		,ReqQty			= dbo.Format_Qty(rd.qty)
		,ReqStock		= dbo.Format_Qty(dbo.fn_inventory_product_get_qty_left(pp.Product_Package_ID, r.request_warehouse_id))
		,SupStock		= dbo.Format_Qty(dbo.fn_inventory_product_get_qty_left(pp.Product_Package_ID, r.supply_warehouse_id))
		,SupQty			= dbo.Format_Qty(dbo.fn_inventory_detail_supply_qty(rd.detail_id))
		,btnaction		= 'Modify'
		,btndelete		= 'Delete'
		,btnsupply		= 'Supply'
		,VarQty			= dbo.Format_Qty(rd.qty - dbo.fn_inventory_detail_supply_qty(rd.detail_id))
	from request_details rd
	,requests r
	,Product_Packages pp
	,Product_Types pt
	,Packages pg
	where rd.request_id = r.request_id
	and rd.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = pg.Package_ID
	and r.request_id = @request_id
	and pt.Name like '%' + @search + '%'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_view_request_items_available =====
CREATE proc sp_inventory_view_request_items_available
(@request_id bigint, @search varchar(50) = '')
as
begin
	select top 50
		 Product_Package_ID =  pp.Product_Package_ID
		,Description = pt.Name + '  ' + pg.Description
		,ReqStock		= dbo.Format_Qty(dbo.fn_inventory_product_get_qty_left(pp.Product_Package_ID, r.request_warehouse_id))
		,SupStock		= dbo.Format_Qty(dbo.fn_inventory_product_get_qty_left(pp.Product_Package_ID, r.supply_warehouse_id))
		,btnaction		= 'Add'
	from Product_Packages pp, Product_Types pt, Packages pg, requests r
	where pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = pg.Package_ID
	and r.request_id = @request_id
	and pp.Product_Package_ID not in (select product_package_id from request_details where request_id = @request_id)
	and pt.Name like '%' + @search + '%'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_view_requests =====

CREATE proc sp_inventory_view_requests
(@status_id tinyint = 0, @search varchar(50) = '', @add_archive bit  = 0)
as
begin
	select top 50
		 request_id			= r.request_id
		,request_date		= dbo.format$(r.request_date,'dd/MM/yyyy') 
		,description		= convert(varchar(300), 
									  'Request From ' + ws.Name +
									  ' To ' + wd.Name + ' By ' + r.request_user
									 )
		,items				= (select dbo.Format_Qty(count(1)) from request_details where request_id = r.request_id)
		,status				= s.description
		,action				= convert(varchar(20),'View Items')
		,nxt_status_desc	= s.nxt_status_desc
		,rej_status_desc	= s.rej_status_desc
		,nxt_status_id		= isnull(s.nxt_status_id,0)
		,rej_status_id		= isnull(s.rej_status_id,0)
		,allownxtbtn		= dbo.fn_inventory_request_permit(r.request_id,'update_status')
		,archived			= r.archived
		,logbtn				= convert(varchar(20), 'ViewLog')
	from requests r, request_status s, WareHouses ws, WareHouses wd
	where r.status_id = s.status_id
	and r.request_warehouse_id = ws.WareHouse_ID
	and r.supply_warehouse_id = wd.WareHouse_ID
	and (case @add_archive when 1 then 0 else r.archived end) = 0
	and (case @status_id when 0 then 0 else r.status_id end) = @status_id
	and convert(varchar(50), r.request_id) like  '%' + @search + '%'
	and dbo.fn_inventory_request_permit(r.request_id, 'view') = 1
	order by request_id desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warehouse_dispose_all_items =====
CREATE proc sp_inventory_warehouse_dispose_all_items
(
	 @warehouse_id  int				= null
	,@error_number  int				= 0  out
	,@error_message sysname			= '' out
)
as
begin
	declare 
		 @tran_type_id  int				= 5
		,@remarks		varchar(100)	= 'Disposed Off as Damaged In order to Reset Stock to Zero'

	 set @warehouse_id = null

	 exec sp_inventory_warehouse_transact_all_items 
			   @warehouse_id  = @warehouse_id
			  ,@tran_type_id  = @tran_type_id
			  ,@remarks		  = @remarks
			  ,@error_number  = @error_number  out
			  ,@error_message = @error_message out

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warehouse_expire_all_items =====


create proc sp_inventory_warehouse_expire_all_items
(
	 @warehouse_id  int				= null
	,@error_number  int				= 0  out
	,@error_message sysname			= '' out
)
as
begin
	declare 
		 @tran_type_id  int				= 8
		,@remarks		varchar(100)	= 'Disposed as Expired - to Reset Stock to Zero'

	 exec sp_inventory_warehouse_transact_all_items 
			   @warehouse_id  = @warehouse_id
			  ,@tran_type_id  = @tran_type_id
			  ,@remarks		  = @remarks
			  ,@error_number  = @error_number  out
			  ,@error_message = @error_message out

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warehouse_product_exempts_add =====
create proc sp_inventory_warehouse_product_exempts_add
(@billing_module_id int, @product_type_id int
,@error_number int = 0 out, @error_message sysname = '' out )
as
begin
	
	select @error_number = 0, @error_message = 'Successful !!!'

	begin try
		insert into Accreditor_Product_Exempts(Billing_Module_ID,Product_Type_ID,Begin_Dt,End_Dt)
		select
			  billing_module_id = @billing_module_id
			 ,product_type_id = @product_type_id
			 ,begin_dt = '2014-08-30'
			 ,end_dt = '2014-08-30'
		end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warehouse_product_exempts_delete =====

create proc sp_inventory_warehouse_product_exempts_delete
(@exempt_id bigint, @error_number int = 0 out, @error_message sysname = '' out )
as
begin
	
	select @error_number = 0, @error_message = 'Successful !!!'

	begin try
		delete from Accreditor_Product_Exempts where Exempt_ID = @exempt_id
		end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warehouse_product_exempts_products =====
CREATE proc sp_inventory_warehouse_product_exempts_products
(@billing_module_id int, @search varchar(100) = '')
as
begin
	select
		 Product_Type_ID = pt.Product_Type_ID
		,Code = pt.Code
		,Description  = pt.Name
		,addbtn		 = convert(varchar(50),'Add')
	from Product_Types pt
	where pt.Product_Type_ID not in (select Product_Type_ID
									 from Accreditor_Product_Exempts 
									 where Billing_Module_ID = @billing_module_id)
	and pt.Name like '%' + @search + '%'
	order by pt.Name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warehouse_product_exempts_view =====
CREATE proc sp_inventory_warehouse_product_exempts_view
(@billing_module_id int, @search varchar(100) = '')
as
begin
	select
		 exempt_id = e.Exempt_ID
		,Module = bm.Name
		,Code	 = pt.Code
		,Product = pt.Name
		,removebtn = convert(varchar(50), 'Remove')
	from Accreditor_Product_Exempts e
	, Billing_Modules bm
	, Product_Types pt
	, Product_Packages pp
	where e.Billing_Module_ID = bm.Billing_Module_ID
	and e.Product_Type_ID = pt.Product_Type_ID
	and pt.Product_Type_ID = pp.Product_Type_ID
	and e.Billing_Module_ID = @billing_module_id 
	and pt.name like '%' +  @search + '%'
	order by pt.Name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warehouse_product_header_view =====
CREATE proc sp_inventory_warehouse_product_header_view
(@category_id int = 0)
as
begin
	select
		 warehouse_id  = dbo.My_WareHouse_ID()
		,Warehouse = dbo.Get_My_WareHouse_Name()
		,showdisposebtn = convert(bit,(case when system_user = 'SA' then 1 else 0 end))
		,totaldesc		= convert(varchar(300), 'There are ' 
								+ dbo.format_qty(dbo.fn_inventory_product_category_count(@category_id,'All',default))
								+ ' ' +  pc.Name 
								+ ' In ' +  dbo.Get_My_WareHouse_Name())
								+ ' ( ' + dbo.format_qty(dbo.fn_inventory_product_category_count(@category_id,'Finished',default))
								+ ' Finished )  ( ' + dbo.format_qty(dbo.fn_inventory_product_category_count(@category_id,'Stocked',default))
								+ ' Stocked )'
		,finishdesc		= convert(varchar(300), 'Finished')
		,stockdesc		= convert(varchar(300), ' Stocked ')
		,Category		= pc.Name
	from Product_Category pc
	where pc.Category_ID = @category_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warehouse_product_items_view =====
CREATE proc sp_inventory_warehouse_product_items_view
(@category_id int = 1, @status_id varchar(50) = 'All', @search varchar(100) = '')
as
begin

	if (@status_id = 'All')
	begin
		select top 100
			 product_package_id = pp.Product_Package_ID
			,Category			= pc.Name
			,SubCategory		= ps.Name
			,Code				= pt.Code
			,Description		= pt.Name
			,IssueSize			= pg.Description
			,QtyLeft			= dbo.format_qty(dbo.fn_inventory_product_get_qty_left(pp.Product_Package_ID, default))
			,Ratesbtn			= convert(varchar(50), 'Rates')
			,Exemptsbtn			= convert(varchar(50), 'Exempts')
			,Disposebtn			= convert(varchar(50), 'Dispose')
			,Batchesbtn			= convert(varchar(50), 'Batches')
			,Historybtn			= convert(varchar(50), 'History')
		from Products p, Product_SubCategory ps, Product_Category pc
		,Product_Types pt, Product_Packages pp, Packages pg
		where p.Product_ID = pt.Product_ID
		and pt.Product_Type_ID = pp.Product_Type_ID
		and p.SubCategory_ID = ps.SubCategory_ID
		and ps.Category_ID = pc.Category_ID
		and pp.Package_ID =  pg.Package_ID
		and pc.Category_ID = @category_id
		and pt.Name like '%' + @search + '%'
		order by pt.Name
	end

	if (@status_id = 'Finished')
	begin
		select top 100
			 product_package_id = pp.Product_Package_ID
			,Category			= pc.Name
			,SubCategory		= ps.Name
			,Code				= pt.Code
			,Description		= pt.Name
			,IssueSize			= pg.Description
			,QtyLeft			= dbo.format_qty(dbo.fn_inventory_product_get_qty_left(pp.Product_Package_ID, default))
			,Ratesbtn			= convert(varchar(50), 'Rates')
			,Exemptsbtn			= convert(varchar(50), 'Exempts')
			,Disposebtn			= convert(varchar(50), 'Dispose')
			,Batchesbtn			= convert(varchar(50), 'Batches')
			,Historybtn			= convert(varchar(50), 'History')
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
										and d.warehouse_id = dbo.My_WareHouse_ID()
										and d.qty > 0)
		and pt.Name like '%' + @search + '%'
		order by pt.Name
	end

	if (@status_id = 'Stocked')
	begin
		select top 100
			 product_package_id = pp.Product_Package_ID
			,Category			= pc.Name
			,SubCategory		= ps.Name
			,Code				= pt.Code
			,Description		= pt.Name
			,IssueSize			= pg.Description
			,QtyLeft			= dbo.format_qty(dbo.fn_inventory_product_get_qty_left(pp.Product_Package_ID, default))
			,Ratesbtn			= convert(varchar(50), 'Rates')
			,Exemptsbtn			= convert(varchar(50), 'Exempts')
			,Disposebtn			= convert(varchar(50), 'Dispose')
			,Batchesbtn			= convert(varchar(50), 'Batches')
			,Historybtn			= convert(varchar(50), 'History')
		from Products p, Product_SubCategory ps, Product_Category pc
		,Product_Types pt, Product_Packages pp, Packages pg
		where p.Product_ID = pt.Product_ID
		and pt.Product_Type_ID = pp.Product_Type_ID
		and p.SubCategory_ID = ps.SubCategory_ID
		and ps.Category_ID = pc.Category_ID
		and pp.Package_ID =  pg.Package_ID
		and pc.Category_ID = @category_id
		and dbo.fn_inventory_product_get_qty_left(pp.product_package_id, dbo.My_WareHouse_ID()) > 0
		and pt.Name like '%' + @search + '%'
		order by pt.Name
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warehouse_transact_all_items =====

CREATE proc sp_inventory_warehouse_transact_all_items
(
	 @warehouse_id  int				= null
	,@tran_type_id  int
	,@remarks		varchar(100)
	,@error_number  int				= 0  out
	,@error_message sysname			= '' out
)
as
begin
	declare  
		 @tran_log_id	bigint	= 0
		,@flag			int		= 0

	select 
		 @warehouse_id = isnull(@warehouse_id, dbo.My_WareHouse_ID())
		,@error_number = 0
		,@error_message = 'Successful'

	select 
		@flag = count(1)
	from inventory_batch_display
	where warehouse_id = @warehouse_id
	and qty > 0


	if (@flag = 0)
	begin
		return 0
	end

	begin tran wht
		begin try
			insert into item_tran_log(tran_type_id, origin_id, tax, remarks, WareHouse_ID)values
									 (@tran_type_id,0 ,0 ,@remarks, @warehouse_id)

			set	 @tran_log_id = scope_identity()
		end try
		begin catch
			 select @error_number= error_number(), @error_message = error_message()
			 rollback tran wht
			 return @error_number
		end catch					

		begin try	
			insert into item_tran_details(tran_log_id,invoice_item_id,qty, WareHouse_ID)
				select
					 tran_log_id	= @tran_log_id
					,invoice_item_id
					,qty
					,warehouse_id
				from inventory_batch_display
				where warehouse_id = @warehouse_id
				and qty > 0
		end try	
		begin catch
			 select @error_number= error_number(), @error_message = error_message()
			 rollback tran wht
			 return @error_number
		end catch	
	
		begin try
			update item_tran_log set status_id = 1 where tran_log_id = @tran_log_id
		end try
		begin catch
			 select @error_number= error_number(), @error_message = error_message()
			 rollback tran wht
			 return @error_number
		end catch

	commit tran wht

	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warehouse_transact_package_items =====
CREATE proc sp_inventory_warehouse_transact_package_items
(
	 @product_package_id	int
	,@tran_type_id			int
	,@remarks				varchar(100)
	,@error_number			int				= 0  out
	,@error_message			sysname			= '' out
)
as
begin
	declare  
		 @tran_log_id	bigint	= 0
		,@flag			int		= 0
		,@warehouse_id	int		= dbo.My_WareHouse_ID()

	select 
		 @error_number = 0
		,@error_message = 'Successful'

	select 
		@flag = count(1)
	from inventory_batch_display
	where warehouse_id = @warehouse_id
	and product_package_id = @product_package_id
	and qty > 0


	if (@flag = 0)
	begin
		return 0
	end

	begin tran trn
		begin try
			insert into item_tran_log(tran_type_id, origin_id, tax, remarks, WareHouse_ID)values
									 (@tran_type_id, @product_package_id,0 ,@remarks, @warehouse_id)

			set	 @tran_log_id = scope_identity()
		end try
		begin catch
			 select @error_number= error_number(), @error_message = error_message()
			 rollback tran trn
			 return @error_number
		end catch					

		begin try	
			insert into item_tran_details(tran_log_id,invoice_item_id,qty, WareHouse_ID)
				select
					 tran_log_id	= @tran_log_id
					,invoice_item_id
					,qty
					,warehouse_id
				from inventory_batch_display
				where warehouse_id = @warehouse_id
				and product_package_id = @product_package_id
				and qty > 0
		end try	
		begin catch
			 select @error_number= error_number(), @error_message = error_message()
			  rollback tran trn
			 return @error_number
		end catch

		begin try
			update item_tran_log set status_id = 1 where tran_log_id = @tran_log_id
		end try
		begin catch
			 select @error_number= error_number(), @error_message = error_message()
			  rollback tran trn
			 return @error_number
		end catch

	commit tran trn
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warhouse_product_rate_history_add =====

CREATE proc [dbo].[sp_inventory_warhouse_product_rate_history_add]
(
	 @product_package_id	int
	,@tariff_code_id		int
	,@effective_dt			date
	,@amt					decimal(20,3)
	,@error_number			int		= 0  out
	,@error_message			sysname = '' out
)
as
begin
	declare @billing_module_id smallint,@Counter int = 0
	select 
		 @error_number = 0
		,@error_message = 'Successful !!!'
		,@billing_module_id = @tariff_code_id
		
	select
		@Counter = count(1)
	from branch_Product_Tariff
	where billing_module_id = @billing_module_id
	and Product_Package_ID = @Product_Package_ID
	and effect_dt = @effective_dt

	if (@Counter != 0)
	begin
		begin try
			update branch_Product_Tariff set
				 rate =	@amt
				,description = 'OneTime Rate Updated'
			where billing_module_id = @billing_module_id
			and Product_Package_ID = @Product_Package_ID
			and effect_dt = @effective_dt
		end try
		begin catch
			select @error_number = error_number(), @error_message = error_message()
		end catch

		return @error_number
	end
	
	begin try
		insert branch_Product_Tariff(billing_module_id,Product_Package_ID,effect_dt,rate, description) values
									(@billing_module_id,@product_package_id,@effective_dt,@amt, 'OneTime Rate Change')
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warhouse_product_rate_history_view =====

CREATE proc sp_inventory_warhouse_product_rate_history_view
(@product_package_id int)
as
begin
	select
		 tariff_id	 = t.Tariff_ID
		,Effective	 = dbo.format$(t.effect_dt,'dd-MMM-yyyy')
		,Description = tc.Name + ' Rate'
		,Rate		 = dbo.format#(t.rate,'#.##')
		,CreatedBy	 = t.Create_By + '  on  ' + dbo.format$(t.Create_Dt,'dd-MMM-yyyy hh:mm tt')
	from branch_Product_Tariff t, billing_modules tc
	where t.billing_module_id = tc.Billing_Module_ID
	and t.branch_id = dbo.My_branch_ID()
	and t.Product_Package_ID = @product_package_id
	order by tariff_id desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warhouse_product_rate_view =====

CREATE proc sp_inventory_warhouse_product_rate_view
(@product_package_id int)
as
begin
	select
		 t.Tariff_ID
		,Effective		= t.effect_dt
		,Description	= m.Name + ' Rate'
		,Rate			= t.rate
	from branch_Product_Tariff t, billing_modules m
	where t.billing_module_id = m.Billing_Module_ID
	and t.product_package_id = @product_package_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inventory_warhouse_product_rates_view =====

CREATE proc [dbo].[sp_inventory_warhouse_product_rates_view]
(@product_package_id int)
as
begin
	select
		 tariff_code_id = tc.Billing_Module_ID
		,Description =  tc.Name + ' Rate'
		,Rate = dbo.format#(dbo.fn_branch_product_tariff(default,tc.Billing_Module_ID,@product_package_id , getdate()),'#.##')
		,ModifyBtn = convert(varchar(50),'Update')
	from Billing_Modules tc
	order by tc.Billing_Module_ID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_inverntory_add_request_update =====
create proc sp_inverntory_add_request_update
(@detail_id numeric(30,0), @qty int = 1
,@error_number int = 0 out, @error_message sysname = null out)
as
begin
	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update request_details set qty = @qty
		where detail_id = @detail_id
	end try
	begin catch
		select @error_message = error_message(), @error_number= error_number()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_LIST_AVAILABLE_PRODUCTS_BY_PACKAGE =====
CREATE PROC SP_LIST_AVAILABLE_PRODUCTS_BY_PACKAGE
(@PRODUCT_PACKAGE_ID INT, @SOURCE_QTY INT)
AS
BEGIN
	SELECT 
		 Product_Package_ID = PP.Product_Package_ID
		,Description = '(' + P.Description + ') ' + PT.Name 
		,Package = P.Description
		,Pack_Qty = DBO.FORMAT_QTY(PP.Qty)
		,Convert_Qty = DBO.FORMAT_QTY(dbo.Product_Package_Qty_Convert(@PRODUCT_PACKAGE_ID,PP.Product_Package_ID,@SOURCE_QTY))
		,Qty_Left = DBO.FORMAT_QTY(dbo.Product_Package_ID_Qty_Left(DBO.My_WareHouse_ID(),PP.Product_Package_ID))
	FROM Product_Types PT, Product_Packages PP, Packages P
	WHERE PT.Product_Type_ID = PP.Product_Type_ID
	AND PP.Package_ID = P.Package_ID
	AND PP.Product_Package_ID != @PRODUCT_PACKAGE_ID
	AND PT.Product_Type_ID IN
	(
	SELECT PT.Product_Type_ID
	FROM Product_Types PT, Product_Packages PP
	WHERE PT.Product_Type_ID =  PP.Product_Type_ID
	AND PP.Product_Package_ID = @PRODUCT_PACKAGE_ID
	)
END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_list_facility_ref =====
create proc sp_list_facility_ref
as
begin
	select
		 facility_id
		,description
	from referral_facility
	order by description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_list_facility_trans =====

create proc sp_list_facility_trans
as
begin
	select
		 facility_id
		,description
	from referral_facility
	order by description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_list_wards =====
create proc sp_list_wards
as
begin
	select
		 ward_id
		,description = name
	from wards
	where ward_id ! = 0
	order by name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_locations_update =====

create proc sp_locations_update
(
	 @description	varchar(300)
	,@error_number	int = 0			out
	,@error_message sysname = ''	out
)
as
begin

	declare @flag int = 0

	select 
		 @error_message = 'Successful !!'
		,@error_number = 0

	select 
		@flag = count(1)
	from locations
	where description = @description
	
	if (@flag ! = 0)
	begin
		return 0
	end

	begin try
		insert into locations(description) 
			values (@description)
	end try
	begin catch
		select 
			 @error_number = error_number()
			,@error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_locations_view =====

create proc sp_locations_view
as
begin
	select 
		 location_id 
		,description 
	from locations
	order by description asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ManageLabResultPrint =====
CREATE proc sp_ManageLabResultPrint
(@Criteria sysname,@EnumValue bigint,@Success bit out, @Message sysname out)
as
begin
	select @Success = 1, @Message = 'Successful'
	
	if(@Criteria = 'All')
	begin
		begin try
			update Attendance_Service set	
				[Print] = 1
			where Attendance_ID = @EnumValue
		end try
		begin catch
			select @Message = error_message(), @Success = 0
			return -1
		end catch
		return 0
	end
	
	if(@Criteria = 'None')
	begin
		begin try
			update Attendance_Service set	
				[Print] = 0
			where Attendance_ID = @EnumValue
		end try
		begin catch
			select @Message = error_message(), @Success = 0
			return -1
		end catch
		return 0
	end
	
	if(@Criteria = 'Selected')
	begin
		begin try
			update Attendance_Service set	
				[Print] = ~[Print]
			where Attendance_Service_ID = @EnumValue
		end try
		begin catch
			select @Message = error_message(), @Success = 0
			return -1
		end catch
		return 0
	end
	
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ManageProductRefill =====

create proc sp_ManageProductRefill
(
	 @Command			sysname			= 'Get.Refill.Types'
	,@AttendanceID		bigint			=  null
	,@EnumValue			bigint			=  null
	,@Description		sysname			=  null out
	,@RefillTypeID		int				=  null	out
	,@Success			bit				=  0	out
	,@Message			sysname			=  ''	out
)
as
begin

	select @Success = 1, @Message = 'Success'

		if(@Command = 'Get.Refill.Types')
		begin
			select
				 RefillTypeID
				,Description = p.Description + '   -  ' + (select dbo.format#(count(1),'#') from ProductRefillTable where RefillTypeID = p.RefillTypeID) + ' Drug(s)'
			from ProductRefillTypeTable p
			order by Description asc
		end

		if(@Command = 'Get.Description')
		begin
			select
				@Description = Description
			from ProductRefillTypeTable
			where RefillTypeID = @RefillTypeID

			return 0
		end

		if(@Command = 'Add.Refill.Type')
		begin
			begin try
				insert ProductRefillTypeTable(Description) values (@Description)
				set @RefillTypeID = scope_identity()
			end try
			begin catch
				select @Success = 0, @Message = error_message()
				return -1
			end catch
			return 0
		end

		if(@Command = 'Edit.Refill.Type')
		begin
			begin try
				update ProductRefillTypeTable set Description = @Description where RefillTypeID = @RefillTypeID
			end try
			begin catch
				select @Success = 0, @Message = error_message()
				return -1
			end catch
			return 0
		end

		if(@Command = 'Delete.Refill.Type')
		begin
			begin try
				delete ProductRefillTypeTable where RefillTypeID = @RefillTypeID
			end try
			begin catch
				select @Success = 0, @Message = error_message()
				return -1
			end catch
			return 0
		end

		if(@Command = 'Save.Refill')
		begin
			begin try
				
				if not exists(select request_id from attendance_product_requests where attendance_id = @AttendanceID)
				begin
					select @Success = 0, @Message = 'No Drugs Exists for this Attendance !!'
					return -1
				end

				delete from ProductRefillTable where RefillTypeID = @RefillTypeID

				insert ProductRefillTable(RefillTypeID,ProductPackageID,Qty,Dosage,Frequency,Days)
				select
					 RefillTypeID		= @RefillTypeID
					,ProductPackageID	= r.product_package_id
					,Qty				= r.qty
					,Dosage				= r.dosage
					,Frequency			= r.Frequency
					,Days				= r.Days
				from attendance_product_requests r
				where r.attendance_id = @AttendanceID
			end try
			begin catch
				select @Success = 0, @Message = error_message()
				return -1
			end catch
			return 0
		end

		if(@Command = 'Delete.Refill.Item')
		begin
			begin try
				delete from ProductRefillTable where EnumValue = @EnumValue
			end try
			begin catch
				select @Success = 0, @Message = error_message()
				return -1
			end catch
			return 0
		end

		if(@Command = 'Refill.Attendance')
		begin
			begin try
					insert attendance_product_requests(
						attendance_id
						,product_package_id
						,qty
						,dosage
						,request_date
						,Dose
						,Frequency
						,Days
						,EffectDate
						)

					select
						 attendance_id	= @AttendanceID
						,product_package_id = p.ProductPackageID
						,qty			= p.Qty
						,Dosage			= p.Dosage
						,request_date	= getdate()
						,Dose			= ''
						,Frequency		= p.Frequency
						,Days			= p.Days
						,EffectDate		= getdate()
					from ProductRefillTable p
					where RefillTypeID = @RefillTypeID					
			end try
			begin catch
				select @Success = 0, @Message = error_message()
				return -1
			end catch
			return 0
		end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_MedicalNotesComplainsView =====

create proc sp_MedicalNotesComplainsView
(@AttendanceID bigint)
as
begin
	declare @CategoryID smallint = 6
	
	select
		 NoteID
		,Notes
		,AttendanceID
		,CategoryID
	from MedicalNotesTable
	where AttendanceID = @AttendanceID
	and CategoryID = @CategoryID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_MedicalNotesHPCView =====
create proc sp_MedicalNotesHPCView
(@AttendanceID bigint)
as
begin
	declare @CategoryID smallint = 1
	
	select
		 NoteID
		,Notes
		,AttendanceID
		,CategoryID
	from MedicalNotesTable
	where AttendanceID = @AttendanceID
	and CategoryID = @CategoryID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_MedicalNotesLogView =====
create proc sp_MedicalNotesLogView
(@LogID bigint)
as
begin
	select
		LogID, Notes
	from MedicalNotesLogTable
	where LogID = @LogID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_MedicalNotesManage =====
CREATE proc sp_MedicalNotesManage
(
	 @Action		sysname
	,@AttendanceID	bigint
	,@CategoryID	smallint
	,@Notes			varchar(8000)
	,@LogID			bigint
	,@ErrorNumber	int		= 0  out
	,@ErrorMessage	sysname = '' out
)
as
begin
	declare 
		 @NewUser sysname = system_user
		,@OldUser sysname
	
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	
	if(@Action in ('Add','Insert'))
	begin
		begin try
			insert MedicalNotesLogTable(AttendanceID,CategoryID,Notes)
			select @AttendanceID,@CategoryID,@Notes
		end try
		begin catch
			select @ErrorNumber = -1, @ErrorMessage = error_message()
			return -1
		end catch
		return 0
	end

	if(@Action = 'Update')
	begin
	
		select @OldUser = LogUser from MedicalNotesLogTable where LogID = @LogID
	
		if(@OldUser != @NewUser)
		begin
			select @ErrorNumber = -1, @ErrorMessage = 'Only the Creator of a Note can Modify the same Note !!'
			return -1
		end
	
		begin try
			update MedicalNotesLogTable set
				Notes = @Notes
			where LogID = @LogID
		end try
		begin catch
			select @ErrorNumber = -1, @ErrorMessage = error_message()
			return -1
		end catch
		return 0
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_MedicalNotesNUSView =====

create proc sp_MedicalNotesNUSView
(@AttendanceID bigint)
as
begin
	declare @CategoryID smallint = 5
	
	select
		 NoteID
		,Notes
		,AttendanceID
		,CategoryID
	from MedicalNotesTable
	where AttendanceID = @AttendanceID
	and CategoryID = @CategoryID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_MedicalNotesODQView =====

create proc sp_MedicalNotesODQView
(@AttendanceID bigint)
as
begin
	declare @CategoryID smallint = 2
	
	select
		 NoteID
		,Notes
		,AttendanceID
		,CategoryID
	from MedicalNotesTable
	where AttendanceID = @AttendanceID
	and CategoryID = @CategoryID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_MedicalNotesOPEView =====

create proc sp_MedicalNotesOPEView
(@AttendanceID bigint)
as
begin
	declare @CategoryID smallint = 3
	
	select
		 NoteID
		,Notes
		,AttendanceID
		,CategoryID
	from MedicalNotesTable
	where AttendanceID = @AttendanceID
	and CategoryID = @CategoryID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_MedicalNotesPHNView =====

create proc sp_MedicalNotesPHNView
(@AttendanceID bigint)
as
begin
	declare @CategoryID smallint = 4
	
	select
		 NoteID
		,Notes
		,AttendanceID
		,CategoryID
	from MedicalNotesTable
	where AttendanceID = @AttendanceID
	and CategoryID = @CategoryID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_MedicalNotesView =====
CREATE proc sp_MedicalNotesView
(@AttendanceID bigint, @CategoryID smallint)
as
begin
	select
		 NoteID
		,Notes
		,AttendanceID
		,CategoryID = c.CategoryID
		,Description = c.Description
	from MedicalNotesTable n, MedicalNotesCategoryTable c
	where n.CategoryID = c.CategoryID
	and n.AttendanceID = @AttendanceID
	and n.CategoryID = @CategoryID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ModifyWardBed =====
create proc sp_ModifyWardBed
(@BedID int, @BedName sysname, @ErrorNumber int out, @ErrorMessage sysname out)
as
begin
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	begin try
		update WardBedsTable set BedName = @BedName where BedID = @BedID
	end try
	begin catch
		select @ErrorNumber = error_number(), @ErrorMessage = error_message()	
		return -1
	end catch
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_MonthlyProductPackage =====

create proc sp_MonthlyProductPackage
(
	 @Method			sysname = ''
	,@Filter			sysname = ''
	,@ProductPackageID	int		=  null
	,@Success			bit		= 0 out
	,@Message			sysname	= '' out
)
as
begin
	select @Success = 1, @Message = 'Success'

	if(@Method = 'Get.Drugs')
	begin
		select
			 NB			 = row_number() over(order by t.Name)
			,Code		 = t.Code
			,Description = t.Name
			,DateCreated = dbo.FnFormat$(m.DateCreated,'dd-MMM-yyyy')
			,CreatedBy	 = m.CreatedBy
			,CBtn		 = 'Remove'
			,ProductPackageID = m.ProductPackageID
		from MonthlyProductPackageTable m, Product_Packages p, Product_Types t, Products d, Product_SubCategory s
		where m.ProductPackageID = p.Product_Package_ID
		and p.Product_Type_ID = t.Product_Type_ID
		and t.Product_ID = d.Product_ID
		and d.SubCategory_ID = s.SubCategory_ID
		and s.Category_ID = 1
		and t.Name like '%' + @Filter + '%'
		order by t.Name asc
	end

	if(@Method = 'Get.Available.Drugs')
	begin
		select top 50
			 NB				= row_number() over(order by t.Name)
			,Code			= t.Code
			,Description	= t.Name
			,CBtn			= 'Add'
			,ProductPackageID = p.Product_Package_ID
		from  Product_Packages p, Product_Types t, Products d, Product_SubCategory s
		where p.Product_Type_ID = t.Product_Type_ID
		and t.Product_ID = d.Product_ID
		and d.SubCategory_ID = s.SubCategory_ID
		and s.Category_ID = 1
		and p.Product_Package_ID not in (select ProductPackageID from MonthlyProductPackageTable)
		and t.Name like '%' + @Filter + '%'
		order by t.Name asc
	end

	if(@Method = 'Add.Drug')
	begin
		begin try
			insert MonthlyProductPackageTable(ProductPackageID) values(@ProductPackageID)
		end try
		begin catch
			select @Success = 0, @Message = error_message()
		end catch
		return 0
	end

	if(@Method = 'Delete.Drug')
	begin
		begin try
			delete from MonthlyProductPackageTable where ProductPackageID = @ProductPackageID
		end try
		begin catch
			select @Success = 0, @Message = error_message()
		end catch
		return 0
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_nhis_change_tran_status_id =====

create proc sp_nhis_change_tran_status_id
(@form_id bigint, @status_id smallint)
as
begin
		declare @tran_log_id bigint

		select 
			@tran_log_id = a.Tran_Log_ID
		from Attendance a, nhis_claims c
		where a.Attendance_ID = c.attendance_id
		and c.form_id = @form_id

		update Item_Tran_Log
		set Status_ID = @status_id
		where Tran_Log_ID = @tran_log_id
		and Tran_Type_ID = 1
				
end
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_patient_history_view =====
CREATE proc sp_patient_history_view
(@patient_id int)
as
begin
	declare 
	  @AttendanceID bigint
	 ,@EnumValue int
	 ,@Notes	varchar(8000)
	 ,@sum_id	int
	 ,@Counter	int = 0
	 ,@flag		int = 0
	 ,@Width	int
	 ,@Line		varchar(500) = '============================================================================='
	 ,@ShortLine varchar(50) = '========'

	 ,@Dash		varchar(500) = '-------------------------------------------------------------------------------------------------------------------------------'
	 ,@HalfDash	varchar(500) = '--------------------------------------------------------'
	 ,@ShortDash varchar(50) = '------------'

	declare @display table  (display_id		int identity primary key
							,date			varchar(50)	  null
							,description	varchar(2000) null
							,remarks		varchar(2000) null)

	declare @Attendances table(EnumValue int identity primary key, AttendanceID bigint not null unique,RowID int not null default(0), Done bit not null default(0))


	insert @display(date,description) values (@ShortLine,@Line)
	insert @display(description) values ('******************************** PATIENT MEDICAL HISTORY ********************************')
	insert @display(date,description) values (@ShortLine,@Line)

	insert @display(date,description)
	select  'Details',  
			'Patient Name: ' + First_Name + isnull(' ' + Middle_Name,'') + ', ' + Last_Name + char(160) + '                 ' + 
			'Folder #: ' +  Folder_No + char(160)  + '               ' + 
			'Gender: ' + g.Description + char(160)  + '               ' + 
			'Age: ' + dbo.get_age(Birth_Dt, getdate())
	from Patients p, Gender g
	where p.Gender_ID = g.Gender_ID
	and p.Patient_ID = @patient_id

	insert  @display(date,description) values (@ShortLine,@Line)

	insert @Attendances(AttendanceID, RowID)
	select Attendance_ID, RowID = row_number() over(order by  Attendance_ID asc)
	from Attendance 
	where Patient_ID = @patient_id order by 1 desc

	select @Counter = count(1) from @Attendances where Done = 0

	while @Counter > 0
	begin
		select top 1 @EnumValue = EnumValue, @AttendanceID = AttendanceID from @Attendances where Done = 0

			insert @display(description) values ('')
			insert @display(description) values ('')

			insert @display(date,description)
			select
			  date = @ShortDash
			 ,Description =  @HalfDash + 'EPISODE #' + convert(nvarchar(10), d.RowID) + @HalfDash
			from  @Attendances d
			where AttendanceID = @AttendanceID

			insert @display(description) values('*** ATTENDANCE DETAILS ***')

			insert @display(description)
			select 
				  'Date Of Visit: ' + dbo.format$(Start_Dt,'dd/MMM/yyyy')  + '         ' + 
				  'Date Of Discharge: ' + dbo.format$(End_Dt,'dd/MMM/yyy') + '         ' + 
				  'Duration: ' + convert(varchar(20), datediff(day,Start_Dt,End_Dt)) + ' day(s)'
			from Attendance a
			where a.attendance_id = @AttendanceID 

			insert @display(description)
			select 
				description = 'Type Of Visit: '	+ t.Description + '        ' +
							   'Outcome: '		+ o.Description + '        ' +
							   'IPD/OPD: '		+ p.Description + '        ' +
							   'Status: '		+ s.Description
			from attendance a, Outcome o, Attendance_Status s, OPD_IPD p, Attendance_Types t
			where a.Outcome_ID = o.Outcome_ID
			and a.Status_ID =  s.Status_ID
			and a.OPD_IPD_ID = p.OPD_IPD_ID
			and a.Attendance_Type_ID = t.Attendance_Type_ID
			and a.attendance_id = @AttendanceID

			insert @display(description)
			select 
				description = 'Referred From: ' + rf.description + '       ' +
							  'Transfered To: ' + tf.description
			from attendance a,referral_facility rf, referral_facility tf
			where a.referral_facility_id = rf.facility_id
			and  a.transfer_facility_id = tf.facility_id
			and a.attendance_id = @AttendanceID
			and rf.facility_id != 0
			and tf.facility_id != 0

			insert @display(description)
			select
				Description = 'Admitted To: ' + w.name
			from Attendance a, wards w
			where a.ward_id = w.ward_id
			and a.Attendance_ID = @AttendanceID
			and w.ward_id != 0

			----------------------- VITAL SIGNS ------------------
			select @flag = count(1) from attendance_vital_dates where attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** VITAL SIGNS TAKEN ***')
				insert @display(description)
				select
					Description = 
					'Temperature: ' +  dbo.get_attendance_last_vital_reading(@AttendanceID,3) + '     ' +
					'BP: ' + dbo.get_attendance_last_bp(@AttendanceID) + '     ' +
					'Weight: ' + dbo.get_attendance_last_vital_reading(@AttendanceID,1) + '     ' +
					'Height: ' + dbo.get_attendance_last_vital_reading(@AttendanceID,6) + '     ' +
					'BMI: ' + dbo.get_attendance_last_bmi_reading(@AttendanceID)

			end

	
			----------------------- PRESENTED COMPLAINS ------------------
			select @flag = count(1) from attendance_symptoms where attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** PRESENTED COMPLAINS (PC) ***')
				insert @display(description)
				select
					Description = convert(varchar(8000),stuff((select ', ' + dbo.ProperCase(s.description)
				from attendance_symptoms a, symptoms s
				where a.symptom_id = s.symptom_id
				and a.attendance_id = @AttendanceID
				for xml path('')),1,1,''))
			end

			----------------------- HISTORY OF PRESENTED COMPLAINS ------------------
			select @flag = count(1) from attendance_symptoms_notes where attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** HISTORY OF PRESENTED COMPLAINS (HPC) ***')
				select @Notes = notes from attendance_symptoms_notes where attendance_id = @AttendanceID
				insert @display(description) select Sentence from dbo.FNSplitSentence(@Notes,80)		
			end

			----------------------- ON DIRECT QUESTIONS ------------------
			select @flag = count(1) from AttendanceODQTable where AttendanceID = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** ON DIRECT QUESTIONS (ODQ) ***')
				insert @display(description)
				select
					--@Notes = coalesce(@N + char(13) + char(10), '') + dbo.ProperCase(a.Question + ' -> ' + a.Answer)
					Description = convert(varchar(8000),stuff((select ', ' + dbo.ProperCase(a.Answer + ' ' + a.Question)
				from AttendanceODQTable a
				where a.AttendanceID = @AttendanceID
				for xml path('')),1,1,''))	
			end

			----------------------- ON PHYSICAL EXAMINATIONS ------------------
			select @flag = count(1) from AttendancePhysicalExamTable where AttendanceID = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** ON PHYSICAL EXAMINATION ***')
				insert @display(description)
				select
					Description = dbo.ProperCase(a.Test + ' -- ' + a.Result)
				from AttendancePhysicalExamTable a
				where a.AttendanceID = @AttendanceID		
			end

			----------------------- ON LABORATORY EXAMINATIONS ------------------
			select @flag = count(1) from dbo.fn_attendance_service_results(@AttendanceID) t
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** LABORATORY EXAMINATION ***')
				insert @display(description)
				select
					Description = isnull(t.description,'') + isnull('             --- ' + t.result,'')
				from dbo.fn_attendance_service_results(@AttendanceID) t	
			end

			----------------------- DIAGNOSIS MADE ------------------
			select @flag = count(1) from Attendance_Diagnosis where Attendance_ID = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** DIAGNOSIS MADE ***')
				select
					@Notes = convert(varchar(8000),stuff((select ', ' + UPPER(d.Name)
				from Attendance_Diagnosis td, Diagnosis_List d
				where td.Diagnosis_ID = d.Diagnosis_ID
				and td.Attendance_ID = @AttendanceID
				for xml path('')),1,1,''))

				insert @display(description) select Sentence from dbo.FNSplitSentence(@Notes,80)
			end

			----------------------- DOCTORS NOTES ------------------
			select @flag = count(1) from attendance_diagnosis_notes where attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** DOCTOR/PHYSICIAN NOTES ***')

				select @Notes = notes from attendance_diagnosis_notes where attendance_id = @AttendanceID

				insert @display(description) select Sentence from dbo.FNSplitSentence(@Notes,80)
			end

			----------------------- PROCEDURES ------------------
			select @flag = count(1) from attendance_service a, dbo.fn_service_list(2, dbo.today()) s 
			where a.Service_ID = s.Service_ID and s.Group_ID = 3 and a.attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** PROCEDURES ***')

				select
					@Notes = convert(varchar(8000),stuff((select ', ' + UPPER(s.description)
				from attendance_service a, dbo.fn_service_list(2, dbo.today()) s
				where a.service_id = s.service_id
				and a.attendance_id = @AttendanceID
				and s.group_id = 3
				for xml path('')),1,1,''))

				insert @display(description) select Sentence from dbo.FNSplitSentence(@Notes,100)
			end
			
			----------------------- DRUGS PRESCRIBED ------------------
			select @flag = count(1) from attendance_product_requests where attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** DRUGS PRESCRIBED ***')

				--select 
				--	@Width = max(len(pt.Name)) + 5
				--from attendance_product_requests r, Product_Packages pp, Product_Types pt
				--where r.product_package_id = pp.Product_Package_ID
				--and pp.Product_Type_ID = pt.Product_Type_ID
				--and r.attendance_id = @AttendanceID

				insert @display(description)
				select
					--Description = convert(varchar(10),row_number() over(order by r.request_id)) + ') ' +  pt.Name + space(@Width-len(pt.Name)) + '(' + upper(r.dosage) + ')'
					Description = right(' ' + convert(varchar(5),row_number() over(order by r.request_id)),2) + ') '
								 + pt.Name + ' - (' + upper(r.dosage) + ')'
				from attendance_product_requests r, Product_Packages pp, Product_Types pt
				where r.product_package_id = pp.Product_Package_ID
				and pp.Product_Type_ID = pt.Product_Type_ID
				and r.attendance_id = @AttendanceID
			end

			----------------------- DRUGS GIVEN TO PATIENT ------------------
			select @flag = count(1) from inventory v, attendance a  where v.tran_log_id = a.Tran_Log_ID and a.attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('    **QTY**   *** DRUGS DISPENSED TO PATIENT ***')

				insert @display(description)
				select
					 description = right(' ' + convert(varchar(5),row_number() over(order by v.detail_log_id)),2) + ')   ' 
								   --+ dbo.centerdata(dbo.format_qty(abs(v.qty)) ,10) + '  '
								   + right('   ' + dbo.format_qty(abs(v.qty)),3) + '          '
								   + pt.name + isnull(' - (' + upper(v.usage) + ')','')
				from inventory v, invoice_items ci, invoice c
				, product_packages pp, product_types pt, packages p, attendance a
				where v.invoice_item_id = ci.invoice_item_id
				and ci.invoice_id = c.invoice_id
				and v.product_package_id = pp.product_package_id
				and pp.product_type_id = pt.product_type_id
				and pp.package_id = p.package_id
				and v.tran_log_id = a.Tran_Log_ID
				and a.Attendance_ID = @AttendanceID
			end

		update @Attendances set Done = 1 where EnumValue = @EnumValue
		select @Counter = count(1) from @Attendances where Done = 0		
	end

	select * from @display order by display_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_patient_history_view_old =====
CREATE proc sp_patient_history_view
(@patient_id int)
as
begin
	declare @flag int
	 ,@attendance_id bigint
	 ,@nattendance_id bigint
	 ,@group_id tinyint
	 ,@header varchar(50)
	 ,@Notes varchar(8000)
	 ,@sum_id int
	 ,@Counter int = 0
	 ,@sep varchar(500) = '===================================================================='

	declare @history table  (history_id		int			 identity primary key
							,attendance_id	bigint		 null
							,group_id		tinyint		 null
							,start_date		datetime	 null
							,endin_date		datetime	 null
							,description	varchar(1000) null
							,qty			varchar(10)	 null
							,remarks		varchar(1000) null
							,header			varchar(1000)  null)

	declare @display table  (display_id		int identity primary key
							,date			varchar(50)	 null
							,description	varchar(2000) null
							,remarks		varchar(2000) null)

	declare @attend table(attendance_id	bigint	not null primary key)
	declare @attendNotes table(attendance_id	bigint	not null primary key, Notes varchar(8000), Done bit not null default(0), CreateDate date null)

	declare @displaysum table(sum_id int identity primary key, attendance_id	bigint	not null, group_id tinyint not null, header varchar(50)  null)

	insert into @history(group_id, header,attendance_id, description, start_date, endin_date)
	select
		 group_id		= 1
		,header		    = 'Attendance'
		,attendance_id  = a.Attendance_ID 
		,description	= 'Visit #:' +  convert(varchar(50), row_number() over(order by attendance_id))
		,start_date		= a.Start_Dt
		,endin_date		= a.End_Dt
	from attendance a
	where a.Patient_ID = @patient_id

	insert into @history(group_id, header,attendance_id, description, start_date)
		select
			 group_id	   = 3
			,header		   = 'Symptoms Shown'
			,attendance_id = ts.attendance_id
			,description  = s.description
			,start_date  = ts.created_on
	from attendance_symptoms ts, symptoms s, attendance a
	where ts.symptom_id = s.symptom_id
	and ts.attendance_id = a.Attendance_ID
	and a.patient_id = @patient_id

	insert into @history(group_id, header,attendance_id, description, start_date)
		select
			 group_id	   = 4
			,header		   = 'Remarks on Signs&Symptoms / Examination'
			,attendance_id = n.attendance_id
			,description  = convert(varchar(800),n.notes)
			,start_date  = n.create_dt
		from attendance_symptoms_notes n,attendance a
		where n.attendance_id = a.Attendance_ID
		and a.Patient_ID  = @patient_id


	insert into @history(group_id, header,attendance_id, description, start_date)
	select
			 group_id	   = 5
			,header		   = 'Diagnosis Made'
			,attendance_id = td.attendance_id
			,description  = d.Name
			,start_date  = td.Diagnosis_Dt
	from Attendance_Diagnosis td, Diagnosis_List d, attendance a
	where td.Diagnosis_ID = d.Diagnosis_ID
	and td.attendance_id = a.Attendance_ID
	and a.patient_id = @patient_id
	order by attendance_id asc, Amt asc

	--insert into @history(group_id, header,attendance_id, description, start_date)
	--	select
	--		 group_id	   = 6
	--		,header		   = 'Remarks On Diagnosis Made'
	--		,attendance_id = n.attendance_id
	--		,description  = convert(varchar(800),n.notes)
	--		,start_date  = n.create_dt
	--	from attendance_diagnosis_notes n,attendance a
	--	where n.attendance_id = a.Attendance_ID
	--	and a.Patient_ID  = @patient_id

	insert @attendNotes(attendance_id,Notes, CreateDate)
	select 
		a.Attendance_ID, n.notes, n.create_dt
	from attendance_diagnosis_notes n, attendance a
	where n.attendance_id = a.Attendance_ID
	and a.Patient_ID = @patient_id

	select @Counter = count(1) from @attendNotes

	while @Counter > 0
	begin
		select top 1
			@attendance_id = attendance_id, @Notes  = Notes
		from @attendNotes where Done = 0

		insert @history(group_id, header,attendance_id, description, start_date)
		select
			 group_id	   = 6
			,header		   = 'Doctors Notes'
			,attendance_id = @attendance_id
			,description  = n.Sentence
			,start_date  = null
		from @attendNotes a, dbo.FNSplitSentence(@Notes,80) n
		where a.attendance_id = @attendance_id
		order by a.attendance_id, n.Rows

		update @attendNotes set Done = 1 where attendance_id = @attendance_id

		select @Counter = count(1) from @attendNotes where Done = 0
	end



	insert into @history(group_id,header,attendance_id, description, start_date)
	select
		 group_id		= 8
		,header			= 'Procedure Made'
		,attendance_id	= t.Attendance_ID
		,description	= s.description
		,start_date		= a.service_dt
	from attendance_service a, dbo.fn_service_list(2, dbo.today()) s, attendance t
	where a.service_id = s.service_id
	and a.attendance_id = t.attendance_id
	and t.Patient_ID = @patient_id
	and s.group_id = 3


	insert into @history(group_id, header,attendance_id, description, start_date, qty)
	select
		 group_id		= 9
		,header			= 'Drugs Issued'
		,attendance_id	= a.Attendance_ID
		,description	=  pt.name + isnull(' (' + v.usage + ')','')
		,start_date		= v.date
		,qty			 = dbo.format_qty(abs(v.qty)) 
	from inventory v, invoice_items ci, invoice c
	, product_packages pp, product_types pt, packages p, attendance a
	where v.invoice_item_id = ci.invoice_item_id
	and ci.invoice_id = c.invoice_id
	and v.product_package_id = pp.product_package_id
	and pp.product_type_id = pt.product_type_id
	and pp.package_id = p.package_id
	and v.tran_log_id = a.Tran_Log_ID
	and a.patient_id = @patient_id


	insert into @history(group_id, header,attendance_id, description, start_date, qty)
	select
		 group_id		= 10
		,header			= 'Drugs Prescribed'
		,attendance_id	= a.Attendance_ID
		,description	=  pt.name + isnull(' (' + r.dosage + ')','')
		,start_date		= r.request_date
		,qty			 = dbo.format_qty(abs(r.qty))
	from attendance_product_requests r, Product_Packages pp, Product_Types pt, attendance a
	where r.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and r.attendance_id = a.Attendance_ID
	and a.Patient_ID	= @patient_id

	insert into @attend(attendance_id)
	select distinct
		attendance_id = d.attendance_id
	from attendance_vital_dates d, Attendance a
	where d.attendance_id = a.Attendance_ID
	and a.Patient_ID = @patient_id

	select @flag = count(1) from @attend

	while @flag > 0
	begin

		select top 1
			@attendance_id = attendance_id
		from @attend

		insert into @history(group_id, header,attendance_id, description, start_date)
		select
		 group_id		= 2
		,header			= 'Vitals Taken'
		,attendance_id	= @attendance_id
		,description	= vs.Name + ' - ' + 
							(case when dbo.fn_attendance_vital_sign_last_value(@attendance_id, vs.vital_id) = 0 then 'Never Checked'
							else convert(varchar(20), dbo.fn_attendance_vital_sign_last_value(@attendance_id, vs.vital_id)) + ' ' +  vs.Symbol
							end)
		 ,start_date =   dbo.fn_attendance_vital_sign_last_date(@attendance_id, vs.vital_id) 
		from Vital_Signs vs
		where allow_view = 1
		and dbo.fn_attendance_vital_sign_last_date(@attendance_id, vs.vital_id) is not null


		insert into @history(group_id, header,attendance_id, description, start_date, remarks)
		select
			 group_id		= 7
			,header			= 'Laboratory Tests and Results'
			,attendance_id	= @attendance_id
			,description	= t.description 
			,start_date		= t.date
			,remarks		= t.result		
		from dbo.fn_attendance_service_results(@attendance_id) t

		delete from @attend where attendance_id = @attendance_id

		select @flag = count(1) from @attend

	end

	insert into @displaysum(attendance_id,group_id,header)
	select distinct
		attendance_id, group_id, header
	from @history
	order by attendance_id desc, group_id

	select @flag = count(1) from @displaysum

	insert into @display(description) values (@sep)
	insert into @display(description) values ('******************************** PATIENT MEDICAL HISTORY ********************************')
	insert into @display(description) values (@sep)

	insert into @display(description)
	select 'Patient Name: ' + First_Name + isnull(' ' + Middle_Name,'') + ', ' + Last_Name
	from Patients 	where Patient_ID = @patient_id

	insert into @display(description)
	select 'Folder Number: ' + Folder_No + '    Gender:' + g.Description + '     Age:' + dbo.get_age(Birth_Dt, getdate())
	from Patients p, Gender g
	where p.Gender_ID = g.Gender_ID
	and p.Patient_ID = @patient_id

	insert into @display(description) values (@sep)

	while @flag > 0
	begin
		select top 1
			 @sum_id = sum_id
		from @displaysum
		order by sum_id

		select 
			@attendance_id = attendance_id, @group_id = group_id, @header = header
		from @displaysum
		where sum_id = @sum_id

		if (@group_id = 1)
		begin

			insert into @display(description)
			select 
				description =  description + '   Date Visited: ' +  dbo.format$(start_date,'ddd dd MMMM, yyyy')
			from @history where attendance_id = @attendance_id and group_id = @group_id

			insert into @display(description)
			select 
				description =  '.             Period: ' + dbo.format$(start_date,'dd/MMM/yyyy') + '   -  ' + dbo.format$(endin_date,'dd/MMM/yyy') + '         ' + convert(varchar(20), datediff(day,start_date,endin_date)) + ' day(s)'
			from @history where attendance_id = @attendance_id and group_id = @group_id


			insert into @display(description)
			select 
				description =  '.       Outcome: ' + o.Description + '           Claim Status:' + s.Description + '          IPD/OPD: ' + p.Description
			from attendance a, Outcome o, Attendance_Status s, OPD_IPD p
			where a.Outcome_ID = o.Outcome_ID
			and a.Status_ID =  s.Status_ID
			and a.OPD_IPD_ID = p.OPD_IPD_ID
			and a.attendance_id = @attendance_id

			insert into @display(description)
			select 
				description =  'Referred From: ' + rf.description
			from attendance a,referral_facility rf
			where a.referral_facility_id = rf.facility_id
			and a.attendance_id = @attendance_id
	 
	 		insert into @display(description)
			select 
				description =  'Transfered To: ' + tf.description
			from attendance a, referral_facility tf
			where  a.transfer_facility_id = tf.facility_id
			and a.attendance_id = @attendance_id

		end

		if (@group_id in (2,3,4,5,6,8))
		begin
			insert into @display(description) values ('')

			set @header = '**   Date   **' + '      ' + '*** ' +  @header + ' ***'
			insert @display(date,description, remarks) values ('', @header, '')

			insert @display(date, description, remarks)
			select 
				 date		 = '' 
				--,description = dbo.format$(start_date,'dd/MMM/yyy') + '      ' + description
				,description = isnull(dbo.format$(start_date,'dd/MMM/yyy'),'                ') + '      ' + description
				,remarks	 = ''
			from @history 
			where attendance_id = @attendance_id 
			and group_id = @group_id
		end

		if (@group_id = 7)
		begin
			insert into @display(description) values ('')
			set @header = '** Date **' + '      ' +  '*** ' +  @header + ' ***' + '               - ' + '**Results**'
			insert into @display(date,description,remarks) values ('',@header,'')
			insert into @display(date, description, remarks)
			select 
				 date			= '' 
				,description	= dbo.format$(start_date,'dd/MMM/yyy') + '      ' + description + '               - ' + isnull(remarks,'')
				,remarks		= ''
			from @history 
			where attendance_id = @attendance_id 
			and group_id = @group_id
		end

		if (@group_id in (9,10))
		begin
			insert into @display(description) values ('')
			set @header =  '** Date **' + '      ' + '**Qty**' + '      ' +  '*** ' +  @header + ' ***'
			insert into @display(date,description,remarks) values ('', @header, '')

			insert into @display(date, description, remarks)
			select 
				 date = ''
				,description = dbo.format$(start_date,'dd/MMM/yyy') + '      ' + dbo.centerdata(qty,10) + '      ' + description
				,qty  = ''
			from @history
			where attendance_id = @attendance_id 
			and group_id = @group_id
		end

		select top 1
			 @nattendance_id = attendance_id
		from @displaysum
		where sum_id ! = @sum_id
		order by sum_id

		if (@nattendance_id != @attendance_id)
		begin
			insert into @display(description) values ('')
			insert into @display(description) values (@sep)
		end

		delete from @displaysum where sum_id = @sum_id

		select @flag = count(1) from @displaysum

	end

	select * from @display
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_patient_history_view_V5 =====
create proc sp_patient_history_view_V5
(@patient_id int)
as
begin
	declare 
	  @AttendanceID bigint
	 ,@EnumValue int
	 ,@Notes	varchar(8000)
	 ,@sum_id	int
	 ,@Counter	int = 0
	 ,@flag		int = 0
	 ,@Width	int
	 ,@Line		varchar(500) = '============================================================================='
	 ,@ShortLine varchar(50) = '========'

	 ,@Dash		varchar(500) = '-------------------------------------------------------------------------------------------------------------------------------'
	 ,@HalfDash	varchar(500) = '--------------------------------------------------------'
	 ,@ShortDash varchar(50) = '------------'

	declare @display table  (display_id		int identity primary key
							,date			varchar(50)	  null
							,description	varchar(2000) null
							,remarks		varchar(2000) null)

	declare @Attendances table(EnumValue int identity primary key, AttendanceID bigint not null unique,RowID int not null default(0), Done bit not null default(0))


	insert @display(date,description) values (@ShortLine,@Line)
	insert @display(description) values ('******************************** PATIENT MEDICAL HISTORY ********************************')
	insert @display(date,description) values (@ShortLine,@Line)

	insert @display(date,description)
	select  'Details',  
			'Patient Name: ' + First_Name + isnull(' ' + Middle_Name,'') + ', ' + Last_Name + char(160) + '                 ' + 
			'Folder #: ' +  Folder_No + char(160)  + '               ' + 
			'Gender: ' + g.Description + char(160)  + '               ' + 
			'Age: ' + dbo.get_age(Birth_Dt, getdate())
	from Patients p, Gender g
	where p.Gender_ID = g.Gender_ID
	and p.Patient_ID = @patient_id

	insert  @display(date,description) values (@ShortLine,@Line)

	insert @Attendances(AttendanceID, RowID)
	select Attendance_ID, RowID = row_number() over(order by  Attendance_ID asc)
	from Attendance 
	where Patient_ID = @patient_id order by 1 desc

	select @Counter = count(1) from @Attendances where Done = 0

	while @Counter > 0
	begin
		select top 1 @EnumValue = EnumValue, @AttendanceID = AttendanceID from @Attendances where Done = 0

			insert @display(description) values ('')
			insert @display(description) values ('')

			insert @display(date,description)
			select
			  date = @ShortDash
			 ,Description =  @HalfDash + 'EPISODE #' + convert(nvarchar(10), d.RowID) + @HalfDash
			from  @Attendances d
			where AttendanceID = @AttendanceID

			insert @display(description) values('*** ATTENDANCE DETAILS ***')

			insert @display(description)
			select 
				  'Date Of Visit: ' + dbo.format$(Start_Dt,'dd/MMM/yyyy')  + '         ' + 
				  'Date Of Discharge: ' + dbo.format$(End_Dt,'dd/MMM/yyy') + '         ' + 
				  'Duration: ' + convert(varchar(20), datediff(day,Start_Dt,End_Dt)) + ' day(s)'
			from Attendance a
			where a.attendance_id = @AttendanceID 

			insert @display(description)
			select 
				description = 'Type Of Visit: '	+ t.Description + '        ' +
							   'Outcome: '		+ o.Description + '        ' +
							   'IPD/OPD: '		+ p.Description + '        ' +
							   'Status: '		+ s.Description
			from attendance a, Outcome o, Attendance_Status s, OPD_IPD p, Attendance_Types t
			where a.Outcome_ID = o.Outcome_ID
			and a.Status_ID =  s.Status_ID
			and a.OPD_IPD_ID = p.OPD_IPD_ID
			and a.Attendance_Type_ID = t.Attendance_Type_ID
			and a.attendance_id = @AttendanceID

			insert @display(description)
			select 
				description = 'Referred From: ' + rf.description + '       ' +
							  'Transfered To: ' + tf.description
			from attendance a,referral_facility rf, referral_facility tf
			where a.referral_facility_id = rf.facility_id
			and  a.transfer_facility_id = tf.facility_id
			and a.attendance_id = @AttendanceID
			and rf.facility_id != 0
			and tf.facility_id != 0

			insert @display(description)
			select
				Description = 'Admitted To: ' + w.name
			from Attendance a, wards w
			where a.ward_id = w.ward_id
			and a.Attendance_ID = @AttendanceID
			and w.ward_id != 0

			----------------------- VITAL SIGNS ------------------
			select @flag = count(1) from attendance_vital_dates where attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** VITAL SIGNS TAKEN ***')
				insert @display(description)
				select
					Description = 
					'Temperature: ' +  dbo.get_attendance_last_vital_reading(@AttendanceID,3) + '     ' +
					'BP: ' + dbo.get_attendance_last_bp(@AttendanceID) + '     ' +
					'Weight: ' + dbo.get_attendance_last_vital_reading(@AttendanceID,1) + '     ' +
					'Height: ' + dbo.get_attendance_last_vital_reading(@AttendanceID,6) + '     ' +
					'BMI: ' + dbo.get_attendance_last_bmi_reading(@AttendanceID)

			end

	
			----------------------- PRESENTED COMPLAINS ------------------
			select @flag = count(1) from attendance_symptoms where attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** PRESENTED COMPLAINS (PC) ***')
				insert @display(description)
				select
					Description = convert(varchar(8000),stuff((select ', ' + dbo.ProperCase(s.description)
				from attendance_symptoms a, symptoms s
				where a.symptom_id = s.symptom_id
				and a.attendance_id = @AttendanceID
				for xml path('')),1,1,''))
			end

			----------------------- HISTORY OF PRESENTED COMPLAINS ------------------
			select @flag = count(1) from attendance_symptoms_notes where attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** HISTORY OF PRESENTED COMPLAINS (HPC) ***')
				select @Notes = notes from attendance_symptoms_notes where attendance_id = @AttendanceID
				insert @display(description) select Sentence from dbo.FNSplitSentence(@Notes,80)		
			end

			----------------------- ON DIRECT QUESTIONS ------------------
			select @flag = count(1) from AttendanceODQTable where AttendanceID = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** ON DIRECT QUESTIONS (ODQ) ***')
				insert @display(description)
				select
					--@Notes = coalesce(@N + char(13) + char(10), '') + dbo.ProperCase(a.Question + ' -> ' + a.Answer)
					Description = convert(varchar(8000),stuff((select ', ' + dbo.ProperCase(a.Answer + ' ' + a.Question)
				from AttendanceODQTable a
				where a.AttendanceID = @AttendanceID
				for xml path('')),1,1,''))	
			end

			----------------------- ON PHYSICAL EXAMINATIONS ------------------
			select @flag = count(1) from AttendancePhysicalExamTable where AttendanceID = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** ON PHYSICAL EXAMINATION ***')
				insert @display(description)
				select
					Description = dbo.ProperCase(a.Test + ' -- ' + a.Result)
				from AttendancePhysicalExamTable a
				where a.AttendanceID = @AttendanceID		
			end

			----------------------- ON LABORATORY EXAMINATIONS ------------------
			select @flag = count(1) from dbo.fn_attendance_service_results(@AttendanceID) t
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** LABORATORY EXAMINATION ***')
				insert @display(description)
				select
					Description = isnull(t.description,'') + isnull('             --- ' + t.result,'')
				from dbo.fn_attendance_service_results(@AttendanceID) t	
			end

			----------------------- DIAGNOSIS MADE ------------------
			select @flag = count(1) from Attendance_Diagnosis where Attendance_ID = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** DIAGNOSIS MADE ***')
				select
					@Notes = convert(varchar(8000),stuff((select ', ' + UPPER(d.Name)
				from Attendance_Diagnosis td, Diagnosis_List d
				where td.Diagnosis_ID = d.Diagnosis_ID
				and td.Attendance_ID = @AttendanceID
				for xml path('')),1,1,''))

				insert @display(description) select Sentence from dbo.FNSplitSentence(@Notes,80)
			end

			----------------------- DOCTORS NOTES ------------------
			select @flag = count(1) from attendance_diagnosis_notes where attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** DOCTOR/PHYSICIAN NOTES ***')

				select @Notes = notes from attendance_diagnosis_notes where attendance_id = @AttendanceID

				insert @display(description) select Sentence from dbo.FNSplitSentence(@Notes,80)
			end

			----------------------- PROCEDURES ------------------
			select @flag = count(1) from attendance_service a, dbo.fn_service_list(2, dbo.today()) s 
			where a.Service_ID = s.Service_ID and s.Group_ID = 3 and a.attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** PROCEDURES ***')

				select
					@Notes = convert(varchar(8000),stuff((select ', ' + UPPER(s.description)
				from attendance_service a, dbo.fn_service_list(2, dbo.today()) s
				where a.service_id = s.service_id
				and a.attendance_id = @AttendanceID
				and s.group_id = 3
				for xml path('')),1,1,''))

				insert @display(description) select Sentence from dbo.FNSplitSentence(@Notes,100)
			end
			
			----------------------- DRUGS PRESCRIBED ------------------
			select @flag = count(1) from attendance_product_requests where attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('*** DRUGS PRESCRIBED ***')

				--select 
				--	@Width = max(len(pt.Name)) + 5
				--from attendance_product_requests r, Product_Packages pp, Product_Types pt
				--where r.product_package_id = pp.Product_Package_ID
				--and pp.Product_Type_ID = pt.Product_Type_ID
				--and r.attendance_id = @AttendanceID

				insert @display(description)
				select
					--Description = convert(varchar(10),row_number() over(order by r.request_id)) + ') ' +  pt.Name + space(@Width-len(pt.Name)) + '(' + upper(r.dosage) + ')'
					Description = right(' ' + convert(varchar(5),row_number() over(order by r.request_id)),2) + ') '
								 + pt.Name + ' - (' + upper(r.dosage) + ')'
				from attendance_product_requests r, Product_Packages pp, Product_Types pt
				where r.product_package_id = pp.Product_Package_ID
				and pp.Product_Type_ID = pt.Product_Type_ID
				and r.attendance_id = @AttendanceID
			end

			----------------------- DRUGS GIVEN TO PATIENT ------------------
			select @flag = count(1) from inventory v, attendance a  where v.tran_log_id = a.Tran_Log_ID and a.attendance_id = @AttendanceID
			if (@flag != 0)
			begin
				insert @display(description) values ('')
				insert @display(description) values ('    **QTY**   *** DRUGS DISPENSED TO PATIENT ***')

				insert @display(description)
				select
					 description = right(' ' + convert(varchar(5),row_number() over(order by v.detail_log_id)),2) + ')   ' 
								   --+ dbo.centerdata(dbo.format_qty(abs(v.qty)) ,10) + '  '
								   + right('   ' + dbo.format_qty(abs(v.qty)),3) + '          '
								   + pt.name + isnull(' - (' + upper(v.usage) + ')','')
				from inventory v, invoice_items ci, invoice c
				, product_packages pp, product_types pt, packages p, attendance a
				where v.invoice_item_id = ci.invoice_item_id
				and ci.invoice_id = c.invoice_id
				and v.product_package_id = pp.product_package_id
				and pp.product_type_id = pt.product_type_id
				and pp.package_id = p.package_id
				and v.tran_log_id = a.Tran_Log_ID
				and a.Attendance_ID = @AttendanceID
			end

		update @Attendances set Done = 1 where EnumValue = @EnumValue
		select @Counter = count(1) from @Attendances where Done = 0		
	end

	select * from @display order by display_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_PatientsWithoutBedsList =====

CREATE proc sp_PatientsWithoutBedsList
(@WardID int, @Filter nvarchar(100) = '')
as
begin
	select
		 AttendanceID = a.Attendance_ID
		,Description = convert(nvarchar(700), p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name)
		,Gender = G.Description
		,Age	= dbo.FnGetAge(p.Birth_Dt)
		,Status = c.Description
	from attendance a, Patients p, outcome c, Gender g
	where a.Patient_ID = p.Patient_ID
	and a.Outcome_ID = c.Outcome_ID
	and p.Gender_ID = g.Gender_ID
	and a.OPD_IPD_ID = 2
	and a.Outcome_ID in (2,3)
	and a.ward_id = @WardID
	and a.Attendance_ID not in (select isnull(AttendanceID,0) from WardBedsTable)
	and convert(nvarchar(700), p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name) like '%' + @Filter + '%'
	order by convert(nvarchar(700), p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_physician_status_view =====
create proc sp_physician_status_view
as
begin
	select * from physician_status
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_physicians_add =====

create proc sp_physicians_add
(
	 @code			varchar(50)
	,@name			varchar(300)
	,@sign			image =  null
	,@gender_id		char(1)
	,@branch_id		int
	,@error_number	int = 0  out
	,@error_message sysname = '' out
)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		insert into physicians(code,name,gender_id,branch_id, [sign]) values 
					(@code,@name,@gender_id,@branch_id, @sign)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_physicians_delete =====

create proc sp_physicians_delete
(
  @physician_id	int
 ,@error_number int = 0  out
 ,@error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		delete from physicians where physician_id = @physician_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_physicians_list =====

CREATE proc sp_physicians_list
as
begin
	select 
		 physician_id = null
		,description = convert(varchar(500),'< Unknown Physician >')
	union all
	select 
		 physician_id = p.physician_id
		,description = convert(varchar(500), p.name + '  (' + p.code + ')  (' + s.description + ')')
	from physicians p, specialties s 
	where p.specialty_id = s.specialty_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_physicians_update =====

create proc sp_physicians_update
(
	 @physician_id	int
	,@code			varchar(50)
	,@name			varchar(300)
	,@sign			image =  null
	,@gender_id		char(1)
	,@branch_id		int
	,@error_number  int = 0  out
	,@error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update physicians set 
		 code = @code
		,name = @name
		,gender_id = @gender_id
		,branch_id = @branch_id
		,[sign]		=  @sign
		where physician_id = @physician_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_physicians_view =====

CREATE proc [dbo].[sp_physicians_view]
(@physician_id int = 0, @branch_id int = 0, @search varchar(100) = '')
as
begin
	select
		 physician_id = ph.physician_id
		,Code		  = ph.code
		,Name		  = ph.name
		,Gender		  = g.Description
		,specialty    = sp.description
		,Facility	  = fb.Name
		,Mobile		  = ph.mobile
		,Email		  = ph.email
		,Status		  = ps.description
		,CreatedOn    = dbo.format$(ph.created_on ,'dd/MMM/yyyy  hh:mm tt')
		,CreatedBy    = ph.created_by
		,btnModify    = convert(varchar(50),'Modify')
		,btnDelete    = convert(varchar(50),'Delete')
	from physicians ph, Facility_Branches fb, Gender g, specialties sp, physician_status ps
	where ph.branch_id = fb.Branch_ID
	and ph.gender_id = g.gender_id
	and ph.specialty_id = sp.specialty_id
	and ph.status_id = ps.status_id
	and (case @physician_id when 0 then 0 else ph.physician_id end) = @physician_id
	and (case @branch_id when 0 then 0 else fb.branch_id end) = @branch_id
	and (ph.name like '%' + @search + '%' or ph.code like '%' + @search + '%')
	order by ph.name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_PickCashPosting =====

create proc sp_PickCashPosting
(
	 @CashPostingID numeric(38)
	,@Successful	bit		out
	,@Message		sysname out
)
as
begin
	declare @AllowUpdate char(1), @Pick bit
	
	select 
		 @AllowUpdate = AllowUpdate
		,@Pick = ~Pick 
	from CashPostingTable where CashPostingID = @CashPostingID
	
	if (@AllowUpdate = 'N')
	begin
		select @Successful = 0, @Message = 'Cannot Pick Item'
		return -1
	end
	
	begin try
		update CashPostingTable set Pick = @Pick where CashPostingID = @CashPostingID
	end try
	begin catch
		select @Successful = 0, @Message = error_message()
		return -1
	end catch

	select @Successful = 1, @Message = 'Success'
	return 0
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_created_by_list =====

create proc sp_pos_created_by_list
as
begin
	select 
		 created_by = convert(sysname,'A')
		,description = convert(sysname,'< All Users >')
	union all
	select 
		 created_by = SysUser_Name
		,description = SysUser_Name
	from User_Defaults
	where SysUser_Name not like '##%'
	and SysUser_Name not like 'NT%\%'
	order by description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_purchase_add =====
CREATE proc [dbo].[sp_pos_purchase_add]
(
	 @tran_log_id	bigint			out
	,@error_number	int = 0			out
	,@error_message sysname = ''	out
	,@CustomerName	nvarchar(256) = ''
)
as
begin
	declare 
		 @origin_id			bigint		= 0
		,@tran_type_id		tinyint		= 9
		,@tariff_code_id	tinyint		= 1
		,@remarks			varchar(50) = 'WALK-IN CUSTOMER ITEM PURCHASE'
		,@date_time			datetime	=  getdate()

		select @error_number = 0, @error_message = 'Successful'
		
		if(@CustomerName != '')
		begin
			set @remarks = upper(@CustomerName) + ' WALK-IN ITEM PURCHASE'
		end

	begin try
		 insert item_tran_log(tran_type_id, tax, origin_id,remarks, tariff_code_id, create_dt, CustomerName) 
		 values(@tran_type_id,0, @origin_id, @remarks, @tariff_code_id, @date_time, @CustomerName)

		set @tran_log_id = scope_identity()

	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
		return -1
	end catch
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_purchase_details_view =====
CREATE proc sp_pos_purchase_details_view
(@tran_log_id	bigint)
as
begin
	select
		 TransId	= l.Tran_Log_ID
		,CustomerName = l.CustomerName
		,Items		=  (select 
							dbo.format_qty(count(1))
						from Item_Tran_Details_2 
						where Tran_Log_ID = l.tran_log_id)
		,Amount		=  (select 
							dbo.format_money(sum(Net_Amt),0) 
						from Item_Tran_Details_2 
						where Tran_Log_ID = l.tran_log_id)
		,Payments	= (select 
							dbo.format_money(isnull(sum(ph.Amt * pj.Value), 0),0)
						from Patient_Pmt_History ph, Payment_Journal pj
						where ph.Journal_ID = pj.Journal_ID
						and ph.tran_log_id = l.Tran_Log_ID)

		,Variance	=  dbo.format_money(
							(select isnull(sum(ph.Amt * pj.Value), 0)
							from Patient_Pmt_History ph, Payment_Journal pj
							where ph.Journal_ID = pj.Journal_ID
							and ph.tran_log_id = l.Tran_Log_ID)
							-
							(select 
								isnull(sum(Net_Amt),0) 
							from Item_Tran_Details_2 
							where Tran_Log_ID = l.tran_log_id),0
										)
		,CreateBy	= l.Create_By
		,CreatedOn	= dbo.format$(l.Create_Dt,'dd/MM/yy hh:mm tt')
		,Status		= s.Description
		,Warehouse  = w.Name
	from Item_Tran_Log l, Tran_Status s, warehouses w
	where l.Status_ID = s.Status_ID
	and l.warehouse_id = w.WareHouse_ID
	and  l.tran_log_id = @tran_log_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_purchase_drug_add =====

create proc sp_pos_purchase_drug_add
(	 @tran_log_id		bigint
	,@invoice_item_id	bigint
	,@qty				int			 = 1
	,@error_number		int			 = 0	out
	,@error_message		sysname		 = null out)
as
begin
	declare 
		 @unit_price			decimal(20,2)
		,@product_package_id	int
		,@issue_dt				date		= getdate()
		,@physician_id			int			 = null
		,@dosage				varchar(300) = '----'

	
	select @error_number = 0, @error_message = 'Successful'

	select 
		@product_package_id = product_package_id
	from invoice_items
	where invoice_item_id = @invoice_item_id
	
	select 
		 @unit_price = dbo.product_cost_by_date(@product_package_id, tariff_code_id,convert(date, create_dt))
	from item_tran_log
	where tran_log_id = @tran_log_id

	begin try
		insert into item_tran_details_2(tran_log_id,invoice_item_id,unit_amt, issue_dt, physician_id,usage, Qty)
		values (@tran_log_id, @invoice_item_id,@unit_price, @issue_dt, @physician_id, @dosage, @qty)
	end try
	begin catch
			select @error_number = error_number(), @error_message = error_message()
	end catch
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_purchase_GetCustomerName =====
create proc sp_pos_purchase_GetCustomerName
(
	 @tran_log_id	bigint
	,@CustomerName	nvarchar(256) = '' out
)
as
begin
	select
		@CustomerName = CustomerName
	from Item_Tran_Log
	where Tran_Log_ID = @tran_log_id

	select @CustomerName = isnull(@CustomerName, '')
	
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_purchase_items_available_view =====

create proc sp_pos_purchase_items_available_view
(@tran_log_id bigint, @search varchar(50) = '')
as
begin


	select top 20
		 invoice_item_id	= d.invoice_item_id
		,Description		= pt.name + ' (' +  p.description + ')'
		,QtyLeft			= dbo.format_qty(d.qty)
		,Rate				= dbo.format_money(dbo.product_cost_by_date(d.product_package_id, t.tariff_code_id,convert(date,t.create_dt)),0)
		,ExpiryDate			= dbo.format_datetime(iv.expiry_dt, 'dd/MMM/yyyy')
		,BatchNo			= iv.part_no
		,InvoiceNo			= v.invoice_no
		,Payer				= 'P'
		,btnAdd				= convert(sysname, '+')
	from 
	 inventory_batch_display d
	,invoice_items iv
	,invoice v
	,product_packages pp
	,product_types pt
	,packages p
	,item_tran_log t
	where d.invoice_item_id = iv.invoice_item_id
	and iv.invoice_id = v.invoice_id
	and d.product_package_id = pp.product_package_id
	and pp.product_type_id = pt.product_type_id
	and pp.package_id = p.package_id
	and d.qty > 0
	and d.warehouse_id = dbo.my_warehouse_id()
	and t.tran_log_id = @tran_log_id
	and d.invoice_item_id not in
		(select invoice_item_id 
		from item_tran_details 
		where tran_log_id = @tran_log_id
		and warehouse_id = dbo.my_warehouse_id()
			union all
		select invoice_item_id 
		from item_tran_details_2
		where tran_log_id = @tran_log_id
		and warehouse_id = dbo.my_warehouse_id())
	and ((pt.name like '%' + @search + '%')
		 or (part_no like '%' + @search + '%')
		 or (invoice_no like '%' + @search + '%')
		)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_purchase_items_view =====

create proc sp_pos_purchase_items_view
(@tran_log_id bigint)
as
begin
	select
		 detail_log_id = v.detail_log_id
		,IssueDate = dbo.format$(v.[date], 'dd/MMM/yyyy')
		,Description = pt.name + ' (' + p.description + ')'
		,Qty		= dbo.format_qty(abs(v.qty))
		,Rate		= dbo.format_money(abs(v.rate),0)
		,Amount		= dbo.format_money(abs(v.amt),0)
		,Dosage		= v.usage
		,BatchNo	= ci.part_no
		,ExpiryDate = dbo.format$(expiry_dt, 'dd/MMM/yyyy')
		,btnDelete  = convert(sysname, 'X')
		,Payer		= v.payer
		,CreatedBy  = v.create_by + ' @ ' +  dbo.format$(v.create_date,'hh:mm tt')
		,QtyLeft	= dbo.format_qty(dbo.fn_inventory_batch_get_qty_left(v.invoice_item_id, default))
	from inventory			v
		,invoice_items		ci
		,invoice			c
		,product_packages	pp
		,product_types		pt
		,packages			p
	where v.invoice_item_id = ci.invoice_item_id
	and ci.invoice_id = c.invoice_id
	and v.product_package_id = pp.product_package_id
	and pp.product_type_id = pt.product_type_id
	and pp.package_id = p.package_id
	and v.tran_log_id = @tran_log_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_purchase_pay_all =====
CREATE proc sp_pos_purchase_pay_all
(
	 @tran_log_id	bigint
	,@receipt_id	bigint			= 0		output
	,@error_number	int				= 0		output
	,@error_message	sysname			= null	output
)
as
begin

	declare
		 @amt					decimal(20,2)
		,@var					decimal(20,2)
		,@description			varchar(300)	= '' 
		,@attendance_id			bigint			= null
		,@charge_code			smallint		= 12
		,@detail_id				int				= 0
		,@payment_dt			date			= getdate()
		,@payment_tm			time			= getdate()
		,@journal_id			int				= 100
		,@patient_id			bigint			= 0	
		,@add_description		bit				= 0
		,@cheque_no				varchar(20)		= null
		,@entity_category_id	tinyint			= 2
		,@entity_group_id		int				= 0
		,@entity_id				bigint			= 0
		,@list_id				bigint			= 0
		,@flag					int				= 0
		,@detail_charge_code	int				= 19


		select 
			 @error_number  = 0
			,@error_message = 'Successful'
			,@description = Remarks  + ' /Trans#:' + convert(varchar(50), @tran_log_id)	
		from Item_Tran_Log
		where Tran_Log_ID = @tran_log_id


		select 
			@var = (select isnull(sum(ph.Amt * pj.Value), 0)
					from Patient_Pmt_History ph
					,Payment_Journal pj
					where ph.Journal_ID = pj.Journal_ID
					and ph.tran_log_id = @tran_log_id)
					-
					(select 
						isnull(sum(Net_Amt),0) 
					from Item_Tran_Details_2 
					where Tran_Log_ID = @tran_log_id)

	
	if (@var >= 0)
	begin
		select @error_number = -1, @error_message = 'Transaction is already Paid for, Payment Failed'
		return @error_number
	end

	set @amt = @var * -1

	begin try
		insert  patient_pmt_history
				   ([payment_dt]
				   ,[payment_tm]
				   ,[patient_id]
				   ,[journal_id]
				   ,[amt]
				   ,[add_description]
				   ,[description]
				   ,[attendance_id]
				   ,[cheque_no]
				   ,charge_code
				   ,entity_category_id
				   ,entity_group_id
				   ,[entity_id]
				   ,list_id
				   ,tran_log_id)
			 values
					(@payment_dt
					,@payment_tm
					,@patient_id
					,@journal_id
					,@amt
					,@add_description
					,@description
					,@attendance_id
					,@cheque_no
					,@detail_charge_code
					,@entity_category_id
					,@entity_group_id
					,@entity_id
					,@list_id
					,@tran_log_id)
					
			set @receipt_id	= scope_identity()
	end try

	begin catch
			select 
				 @receipt_id	= 0
				,@error_number	= error_number()
				,@error_message	= error_message()

			return @error_number
	end catch


	begin try

		begin
			insert patient_pmt_history_details(receipt_id,trans_dt,description,amt)
			select
				 receipt_id		= @receipt_id
				,trans_dt		= v.date
				,description	= convert(varchar(300), pt.name + ' (' + p.description + ')')
				,amt			= v.amt
			from inventory			v
				,invoice_items		ci
				,invoice			c
				,product_packages	pp
				,product_types		pt
				,packages			p
			where v.invoice_item_id = ci.invoice_item_id
			and ci.invoice_id = c.invoice_id
			and v.product_package_id = pp.product_package_id
			and pp.product_type_id = pt.product_type_id
			and pp.package_id = p.package_id
			and v.tran_log_id = @tran_log_id
		end

			insert CashPostingTable
				(PostingDate
				,PostingTime
				,PostingUser
				,BranchID
				,ItemGuid
				,FinancialCategoryID
				,Narration 
				,Debit
				,Credit
				,AttendanceID
				,ParentID
				,CardID
				,BillingModuleID
				,ReceiptID
				,PatientID
				,Balance)
			select
				 PostingDate		= getdate()
				,PostingTime		= getdate()
				,PostingUser		= system_user
				,BranchID			= c.BranchID
				,ItemGuid			= c.ItemGuid
				,FinancialCategoryID = c.FinancialCategoryID
				,Narration			 = c.Narration
				,Debit				 = 0
				,Credit				 = c.Debit
				,AttendanceID		= c.AttendanceID
				,ParentID			= c.CashPostingID
				,CardID				= c.CardID
				,BillingModuleID	= c.BillingModuleID
				,ReceiptID			= @receipt_id
				,PatientID			= c.PatientID
				,Balance			= 0
			from CashPostingTable c, inventory v
			where c.Guid = v.Guid
			and v.tran_log_id = @tran_log_id

	end try
	begin catch
			select 
				 @error_number	= error_number()
				,@error_message	= error_message()

			return @error_number
	end catch

	begin try
		update Item_Tran_Log set Status_ID = 1 where Tran_Log_ID = @tran_log_id
	end try
	begin catch
			select 
				 @error_number	= error_number()
				,@error_message	= error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_purchase_reciepts_view =====

create proc sp_pos_purchase_reciepts_view
(@tran_log_id bigint)
as
begin
	select
		 RecieptNo		= h.Receipt_ID
		,ReceiptDt		= dbo.format$(h.Create_Dt,'dd/MM/yyyy hh:mm tt')
		,Amount			= dbo.Format_Money(h.Amt,0)
		,Description	= h.Description
		,Journal		= j.Description
		,IssuedBy		= h.Create_By
	from patient_pmt_history h, Payment_Journal j
	where h.Journal_ID = j.Journal_ID
	and h.tran_log_id = @tran_log_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_purchase_Update =====

create proc sp_pos_purchase_Update
(
	 @tran_log_id	bigint
	,@CustomerName	nvarchar(256) = ''
	,@error_number	int = 0			out
	,@error_message sysname = ''	out
)
as
begin
	declare 
		 @remarks varchar(50) = 'WALK-IN CUSTOMER ITEM PURCHASE'

		select @error_number = 0, @error_message = 'Successful'
		
		if(@CustomerName != '')
		begin
			set @remarks = upper(@CustomerName) + ' WALK-IN ITEM PURCHASE'
		end

	begin try
		 update item_tran_log set CustomerName = @CustomerName, Remarks = @remarks where Tran_Log_ID = @tran_log_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
		return -1
	end catch
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_purchase_workbench_summary_view =====

create proc sp_pos_purchase_workbench_summary_view
(@begin_dt		date
,@end_dt		date
,@created_by	sysname = 'A'
,@trans_id		bigint = null)
as
begin
	
	declare @tbl table(trans_id bigint not null primary key
					  ,amt decimal(20,6) not null
					  ,pyt decimal(20,6) not null)

	declare @summary table(id		int identity primary key
						  ,items	int not null
						  ,amt		decimal(20,6)
						  ,pyt		decimal(20,6))

	if (@trans_id is null)
	begin

		insert into @tbl(trans_id,amt,pyt)
		select
			 TransId	= l.Tran_Log_ID
			,amt		=  (select 
								isnull(sum(Net_Amt),0) 
							from Item_Tran_Details_2 
							where Tran_Log_ID = l.tran_log_id)

			,pyt		= (select 
								isnull(sum(ph.Amt * pj.Value), 0)
							from Patient_Pmt_History ph, Payment_Journal pj
							where ph.Journal_ID = pj.Journal_ID
							and ph.tran_log_id = l.Tran_Log_ID)
		from Item_Tran_Log l, Tran_Status s
		where l.Status_ID = s.Status_ID
		and  l.tran_log_id = l.Tran_Log_ID
		and l.Tran_Type_ID = 9
		and convert(date,l.create_dt) between @begin_dt and @end_dt
		and l.create_by = (case when @created_by = 'A' then l.Create_By else @created_by end)
	end

	if (@trans_id is not null)
	begin
		insert into @tbl(trans_id,amt,pyt)
		select
			 TransId	= l.Tran_Log_ID
			,amt		=  (select 
								isnull(sum(Net_Amt),0) 
							from Item_Tran_Details_2 
							where Tran_Log_ID = l.tran_log_id)

			,pyt		= (select 
								isnull(sum(ph.Amt * pj.Value), 0)
							from Patient_Pmt_History ph, Payment_Journal pj
							where ph.Journal_ID = pj.Journal_ID
							and ph.tran_log_id = l.Tran_Log_ID)
		from Item_Tran_Log l, Tran_Status s
		where l.Status_ID = s.Status_ID
		and  l.tran_log_id = l.Tran_Log_ID
		and l.Tran_Type_ID = 9
		and l.Tran_Log_ID  = @trans_id
	end

		insert into @summary(items,amt,pyt)
		select
			 items	= count(1)
			,amt	= sum(amt)
			,pyt	= sum(pyt)
		from @tbl

		select
				 items = dbo.Format_Qty(items)
				,amt = dbo.Format_Money(amt,0)
				,pyt = dbo.Format_Money(pyt,0)
				,varc = dbo.Format_Money(pyt - amt, 0)
		from @summary
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_pos_purchase_workbench_view =====
CREATE proc sp_pos_purchase_workbench_view
(@begin_dt		date
,@end_dt		date
,@created_by	sysname = 'A'
,@Search		nvarchar(256) = ''
,@trans_id		bigint = null)
as
begin
	if (@trans_id is null)
	begin
		select
			 TransId	= l.Tran_Log_ID
			,Customer	= l.CustomerName
			,Items		=  (select 
								dbo.format_qty(count(1))
							from Item_Tran_Details_2 
							where Tran_Log_ID = l.tran_log_id)
			,Amount		=  (select 
								dbo.format_money(isnull(sum(Net_Amt),0),0) 
							from Item_Tran_Details_2 
							where Tran_Log_ID = l.tran_log_id)

			,Payments	= (select 
								dbo.format_money(isnull(sum(ph.Amt * pj.Value), 0),0)
							from Patient_Pmt_History ph, Payment_Journal pj
							where ph.Journal_ID = pj.Journal_ID
							and ph.tran_log_id = l.Tran_Log_ID)

			,Variance	=  dbo.format_money(
								(select isnull(sum(ph.Amt * pj.Value), 0)
								from Patient_Pmt_History ph, Payment_Journal pj
								where ph.Journal_ID = pj.Journal_ID
								and ph.tran_log_id = l.Tran_Log_ID)
								-
								(select 
									isnull(sum(Net_Amt),0) 
								from Item_Tran_Details_2 
								where Tran_Log_ID = l.tran_log_id),0
											)
			,Status		= s.Description
			,CreateBy	= l.Create_By
			,CreatedOn	= dbo.format$(l.Create_Dt,'dd/MM/yy hh:mm tt')
			,Warhouse	= w.Name
			,btn1		= convert(sysname,'...')
			,btn2		= convert(sysname,'Receipt')
			,btn3		= convert(sysname,'ChangeName')
		from Item_Tran_Log l, Tran_Status s, WareHouses w
		where l.Status_ID = s.Status_ID
		and  l.tran_log_id = l.Tran_Log_ID
		and l.warehouse_id = w.WareHouse_ID
		and l.Tran_Type_ID = 9
		and convert(date,l.create_dt) between @begin_dt and @end_dt
		and l.create_by = (case when @created_by = 'A' then l.Create_By else @created_by end)
		order by l.tran_log_id desc
	end

	if (@trans_id is not null)
	begin
		select
			 TransId	= l.Tran_Log_ID
			,Customer	= l.CustomerName
			,Items		=  (select 
								dbo.format_qty(count(1))
							from Item_Tran_Details_2 
							where Tran_Log_ID = l.tran_log_id)
			,Amount		=  (select 
								dbo.format_money(sum(Net_Amt),0) 
							from Item_Tran_Details_2 
							where Tran_Log_ID = l.tran_log_id)

			,Payments	= (select 
								dbo.format_money(isnull(sum(ph.Amt * pj.Value), 0),0)
							from Patient_Pmt_History ph, Payment_Journal pj
							where ph.Journal_ID = pj.Journal_ID
							and ph.tran_log_id = l.Tran_Log_ID)

			,Variance	=  dbo.format_money(
								(select isnull(sum(ph.Amt * pj.Value), 0)
								from Patient_Pmt_History ph, Payment_Journal pj
								where ph.Journal_ID = pj.Journal_ID
								and ph.tran_log_id = l.Tran_Log_ID)
								-
								(select 
									isnull(sum(Net_Amt),0) 
								from Item_Tran_Details_2 
								where Tran_Log_ID = l.tran_log_id),0
											)
			,Status		= s.Description
			,CreateBy	= l.Create_By
			,CreatedOn	= dbo.format$(l.Create_Dt,'dd/MM/yy hh:mm tt')
			,Warhouse	= w.Name
			,btn1		= convert(sysname,'...')
			,btn2		= convert(sysname,'Receipt')
			,btn3		= convert(sysname,'ChangeName')
		from Item_Tran_Log l, Tran_Status s, WareHouses w
		where l.Status_ID = s.Status_ID
		and  l.tran_log_id = l.Tran_Log_ID
		and l.warehouse_id = w.WareHouse_ID
		and l.Tran_Type_ID = 9
		and l.Tran_Log_ID  = @trans_id
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_PostNHISCCCResponse =====
create proc sp_PostNHISCCCResponse
(
	 @Method				nvarchar(128)
    ,@MemberName			NVARCHAR(200)
	,@CardNo				nvarchar(50)
	,@CardType				nvarchar(50)
    ,@HIN					NVARCHAR(50)
    ,@Gender				NVARCHAR(20)
    ,@DateOfBirth			DATE
    ,@EligibilityStartDate	DATE
    ,@EligibilityEndDate	DATE
    ,@Status				NVARCHAR(50)
    ,@AttendanceDate		DATETIME
    ,@MobCCC				NVARCHAR(50)
    ,@PPPCode				NVARCHAR(50)
    ,@PPPName				NVARCHAR(200)
    ,@TransactionID			NVARCHAR(100)
    ,@HPName				NVARCHAR(200)
    ,@HPN					NVARCHAR(50)
	,@StartDate				Date			= null
	,@StartTime				time			= null
	,@OpdIpdID				tinyint			= null
	,@AttendanceTypeID		smallint		= null
	,@FolderNo				varchar(15)		= null
	,@MobileNo				varchar(15)		= null
	,@Address				varchar(300)	= null
	,@Location				varchar(300)	= null
	,@AttendanceID			bigint			= null  out
	,@PatientID				bigint					out
	,@Success				bit						out
	,@Message				nvarchar(500)			out
)
as
begin
	declare 
		 @ResponseID		bigint
		,@CardID			int
		,@Guid				uniqueidentifier = newid()
		,@PaymentModeID		int = 2
		,@Flag				int = 0
		,@ErrorID			int
		,@FirstName			NVARCHAR(200)
		,@MiddleName		NVARCHAR(400)
		,@LastName			NVARCHAR(200)

	select @Success = 1, @Message = 'Successful', @Method = replace(@Method,' ','-')

	if(@Method = 'Check-Eligibility')
	begin
		begin try
			 insert NHISCCCResponseTable
					(MemberName,CardNo,CardType, HIN, Gender, DateOfBirth, EligibilityStartDate, EligibilityEndDate, Status
					, AttendanceDate, MobCCC, PPPCode, PPPName, TransactionID, HPName, HPN,Method,Guid) 
			  values(@MemberName,@CardNo,@CardType, @HIN, @Gender, @DateOfBirth, @EligibilityStartDate, @EligibilityEndDate, @Status
					, @AttendanceDate, @MobCCC, @PPPCode, @PPPName, @TransactionID, @HPName, @HPN,@Method, @Guid)

			  select @ResponseID = scope_identity()
		end try
		begin catch
			 select @Success = 0, @Message = error_message()
			return -1
		end catch

		return 0
	end

	if(@Method = 'Add-Patient-info')
	begin
		select 
			@Flag = count(1) 
		from Patient_Cards 
		where Payment_Mode_ID = @PaymentModeID 
		and Card_No = @CardNo

		if(@Flag > 0)
		begin
			select top 1
				 @Success = 0
				,@Message = 'Card Already in Use by Another Patient with Folder #' + p.Folder_No
			from Patient_Cards c, Patients p
			where c.Patient_ID = p.Patient_ID
			and c.Payment_Mode_ID = @PaymentModeID
			and c.Card_No = @CardNo

			return -1
		end

		select 
			 @MobileNo = ltrim(rtrim(@MobileNo))
			,@Address = ltrim(rtrim(@Address))
			,@Location = ltrim(rtrim(@Location))

		IF (@MobileNo is null
			OR @MobileNo like '%[^0-9]%' 
			OR LEN(@MobileNo) <> 10 
			OR @MobileNo NOT LIKE '0[1-9]%')
		begin
			select
				  @Success = 0
				 ,@Message = 'Phone number must be 10 digits, and in the format 0246204330'
			return -1
		end

		IF (@Address is null OR LEN(@Address) < 1 )
		begin
			select
				  @Success = 0
				 ,@Message = 'Address Must be at least one character'
			return -1
		end

		IF (@Location is null OR LEN(@Location) < 2 )
		begin
			select
				  @Success = 0
				 ,@Message = 'Location Must be at least two Charactors'
			return -1
		end

		begin try
			insert Patients(Branch_ID,Batch_ID,Folder_No,Enroll_Dt,Title_ID,First_Name,Middle_Name,Last_Name
							,Gender_ID,Birth_Dt,Mobile_No,Remarks,Status_ID,Origin_Branch_ID,address,location,Guid)
			select
				 Branch_ID = 1
				,Batch_ID = 1
				,Folder_No = isnull(@FolderNo,'.')
				,Enroll_Dt = getdate()
				,Title_ID = 1
				,First_Name  = upper(n.FirstName)
				,Middle_Name = upper(n.MiddleName)
				,Last_Name = upper(n.LastName)
				,Gender_ID = upper(left(@Gender,1))
				,Birth_Dt	 = @DateOfBirth
				,Mobile_No = @MobileNo
				,Remarks = 'ENTRY MADE VIA NHIS VERIFIER'
				,Status_ID = 1
				,Origin_Branch_ID = 1
				,address = @address
				,location = @location
				,Guid = @Guid
			from  dbo.fnSplitFullName(@MemberName) n

			select @PatientID = Patient_ID from Patients where Guid = @Guid


			insert Patient_Cards(Patient_ID,Payment_Mode_ID,Card_No,Start_Dt,End_Dt,Status_ID,Origin_Branch_ID,card_serial_no,Guid)
				select
					 Patient_ID = @PatientID
					,Payment_Mode_ID = @PaymentModeID
					,Card_No = @CardNo
					,Start_Dt = r.EligibilityStartDate
					,End_Dt = r.EligibilityEndDate
					,Status_ID = s.CardStatusID
					,Origin_Branch_ID = 1
					,card_serial_no = convert(varchar(50),r.TransactionID)
					,Guid = @Guid
				from NHISCCCResponseTable r, NHISCCCStatusMappingTable s
				where r.Status = s.ResponseStatus
				and r.TransactionID = @TransactionID
		end try
		begin catch
				 select @Success = 0, @Message = error_message()
				return -1
		end catch

		select @Message = 'Patient Info Added Successfully !!', @Success = 1
		return 0
	end

	if(@Method = 'Update-Patient-info')
	begin
		select 
			@Flag = count(1) 
		from Patient_Cards 
		where Payment_Mode_ID = @PaymentModeID 
		and Patient_ID != @PatientID
		and Card_No = @CardNo

		if(@Flag > 0)
		begin
			select top 1
				 @Success = 0
				,@Message = 'Card Already in Use by Another Patient with Folder #' + p.Folder_No
			from Patient_Cards c, Patients p
			where c.Patient_ID = p.Patient_ID
			and c.Payment_Mode_ID = @PaymentModeID
			and c.Card_No = @CardNo
			and p.Patient_ID != @PatientID

			return -1
		end

		begin try
			update Patients set
				 First_Name  = upper(n.FirstName)
				,Middle_Name = upper(n.MiddleName)
				,Last_Name = upper(n.LastName)
				,Gender_ID = upper(left(@Gender,1))
				,Birth_Dt	 = @DateOfBirth
			from Patients p, dbo.fnSplitFullName(@MemberName) n
			where p.Patient_ID = @PatientID
		end try
		begin catch
				 select @Success = 0, @Message = error_message()
				return -1
		end catch

		select @Message = 'Patient Info Updated Successfully !!', @Success = 1
		return 0
	end

	if(@Method = 'Add-Card-Info')
	begin

		select 
			@Flag = count(1) 
		from Patient_Cards 
		where Payment_Mode_ID = @PaymentModeID 
		and Patient_ID != @PatientID
		and Card_No = @CardNo

		if(@Flag > 0)
		begin
			select top 1
				 @Success = 0
				,@Message = 'Card Already in Use by Another Patient with Folder #' + p.Folder_No
			from Patient_Cards c, Patients p
			where c.Patient_ID = p.Patient_ID
			and c.Payment_Mode_ID = @PaymentModeID
			and c.Card_No = @CardNo
			and p.Patient_ID != @PatientID

			return -1
		end


		select 
			@Flag = count(1) 
		from Patient_Cards 
		where Patient_ID = @PatientID 
		and Payment_Mode_ID = @PaymentModeID 
		and Card_No = @CardNo

		if(@Flag > 0)
		begin
			select 
				@CardID = Card_ID 
			from Patient_Cards 
			where Patient_ID = @PatientID 
			and Payment_Mode_ID = @PaymentModeID 
			and Card_No = @CardNo
			
			update c set
				 c.Start_Dt = r.EligibilityStartDate
				,c.End_Dt = r.EligibilityEndDate
				,c.Status_ID = s.CardStatusID
			from Patient_Cards c,NHISCCCResponseTable r, NHISCCCStatusMappingTable s
			where c.Card_ID = @CardID
			and  r.Status = s.ResponseStatus
			and r.TransactionID = @TransactionID

			select @Success = 1, @Message = 'Patient NHIS Card Info Updated Successfully !!'

			return 0
		end
		else
		begin
			begin try
				insert Patient_Cards(Patient_ID,Payment_Mode_ID,Card_No,Start_Dt,End_Dt,Status_ID,Origin_Branch_ID,card_serial_no,Guid)
				select
					 Patient_ID = @PatientID
					,Payment_Mode_ID = @PaymentModeID
					,Card_No = @CardNo
					,Start_Dt = r.EligibilityStartDate
					,End_Dt = r.EligibilityEndDate
					,Status_ID = s.CardStatusID
					,Origin_Branch_ID = 1
					,card_serial_no = convert(varchar(50),r.TransactionID)
					,Guid = r.Guid
				from NHISCCCResponseTable r, NHISCCCStatusMappingTable s
				where r.Status = s.ResponseStatus
				and r.TransactionID = @TransactionID

				select @Success = 1, @Message = 'New NHIS Card Added Successfully !!'

			end try
			begin catch
				 select @Success = 0, @Message = error_message()
				return -1
			end catch
		end

		return 0
	end

	if(@Method = 'Update-Card-Info')
	begin

		select 
			@Flag = count(1) 
		from Patient_Cards 
		where Patient_ID != @PatientID 
		and Payment_Mode_ID = @PaymentModeID 
		and Card_No = @CardNo

		if(@Flag > 0)
		begin
			select top 1
				 @Success = 0
				,@Message = 'Card Already in Use by Another Patient with Folder #' + p.Folder_No
			from Patient_Cards c, Patients p
			where c.Patient_ID = p.Patient_ID
			and c.Payment_Mode_ID = @PaymentModeID
			and c.Card_No = @CardNo
			and p.Patient_ID != @PatientID

			return -1
		end


		select 
			@Flag = count(1) 
		from Patient_Cards 
		where Patient_ID = @PatientID 
		and Payment_Mode_ID = @PaymentModeID 
		and Card_No = @CardNo

		if(@Flag > 0)
		begin
			select 
				@CardID = Card_ID 
			from Patient_Cards 
			where Patient_ID = @PatientID 
			and Payment_Mode_ID = @PaymentModeID 
			and Card_No = @CardNo
			
			update c set
				 c.Start_Dt = r.EligibilityStartDate
				,c.End_Dt = r.EligibilityEndDate
				,c.Status_ID = s.CardStatusID
			from Patient_Cards c,NHISCCCResponseTable r, NHISCCCStatusMappingTable s
			where c.Card_ID = @CardID
			and  r.Status = s.ResponseStatus
			and r.TransactionID = @TransactionID

			select @Success = 1, @Message = 'Patient NHIS Card Info Updated Successfully !!'

			return 0
		end
		else
		begin
			begin try
				insert Patient_Cards(Patient_ID,Payment_Mode_ID,Card_No,Start_Dt,End_Dt,Status_ID,Origin_Branch_ID,card_serial_no,Guid)
				select
					 Patient_ID = @PatientID
					,Payment_Mode_ID = @PaymentModeID
					,Card_No = @CardNo
					,Start_Dt = r.EligibilityStartDate
					,End_Dt = r.EligibilityEndDate
					,Status_ID = s.CardStatusID
					,Origin_Branch_ID = 1
					,card_serial_no = convert(varchar(50),r.TransactionID)
					,Guid = r.Guid
				from NHISCCCResponseTable r, NHISCCCStatusMappingTable s
				where r.Status = s.ResponseStatus
				and r.TransactionID = @TransactionID

				select @Success = 1, @Message = 'New NHIS Card Added Successfully !!'

			end try
			begin catch
				 select @Success = 0, @Message = error_message()
				return -1
			end catch
		end

		return 0
	end

	if(@Method = 'Add-Claim-Info')
	begin

		select 
			@Flag = count(1) 
		from Patient_Cards 
		where Patient_ID = @PatientID
		and Payment_Mode_ID = @PaymentModeID
		and Card_No = @CardNo

		if(@Flag = 0)
		begin
			select @Success = 0 ,@Message = 'Card is not Added for Patient, Action Failed !'
			return -1
		end

		select
			@Flag = count(1)
		from NHISCCCResponseTable
		where CardNo = @CardNo
		and convert(date, AttendanceDate) = @StartDate

		if(@Flag = 0)
		begin
			select
				 @Success = 0
				,@Message = 'No CCC found on that Day for Patient, Action Failed'
			return -1
		end

		select top 1
			 @Status = Status
			,@MobCCC = MobCCC
		from NHISCCCResponseTable
		where CardNo = @CardNo
		and convert(date, AttendanceDate) = @StartDate
		order by ResponseID desc

		if(@Status != 'ACTIVE')
		begin
			select @Success = 0, @Message = 'Sorry, Card Not Active, Action Failed !'
			return -1
		end
	
		select 
			@Flag = count(1)
		from Attendance
		where Patient_ID = @PatientID
		and Billing_Module_ID = @PaymentModeID
		and Status_ID = 2

		if(@Flag > 0)
		begin
			select @Success = 0 ,@Message = 'Patient Has a Pending Claim, Action Failed !'
			return -1
		end

		if(@OpdIpdID is null)
		begin
			select @Success = 0, @Message = 'OPD/IPD not Selected, Action Failed !'
			return -1
		end

		if(@AttendanceTypeID is null)
		begin
			select @Success = 0, @Message = 'Attendance Type not Selected, Action Failed !'
			return -1
		end

		if(@StartTime is null)
		begin
			select @Success = 0, @Message = 'Start Time not Selected, Action Failed !'
			return -1
		end

		select 
			@CardID = Card_ID 
		from Patient_Cards 
		where Patient_ID = @PatientID
		and Payment_Mode_ID = @PaymentModeID
		and Card_No = @CardNo


		exec sp_add_attendance
				 @card_id				= @CardID
				,@opd_ipd_id			= @OpdIpdID
				,@attendance_type_id	= @AttendanceTypeID
				,@start_date			= @StartDate
				,@start_time			= @StartTime
				,@verify_code			= @MobCCC
				,@attendance_id			= @AttendanceID out
				,@error_id				= @ErrorID		out
				,@Error_msg				= @Message		out

		if(@ErrorID != 0)
		begin
			select @Success = 0
			return -1
		end

		select @Message = 'New Claim Added Successfully !!', @Success = 1
		return 0
	end


	select @Success = 0, @Message = 'No Method/Action Performed !'

	return -1
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_PrepareNHISNightly =====

create proc [dbo].[sp_PrepareNHISNightly]
as
begin
	delete NightlyNHISTable
	
	insert NightlyNHISTable(AttendanceID,ClaimID,StartDate,OPDIPDID)
	select
		 AttendanceID = a.Attendance_ID
		,ClaimID	  = convert(varchar(50), a.attendance_id) + 'N'
		,StartDate	  = convert(date, a.start_dt)
		,OPDIPDID	  = a.OPD_IPD_ID
	from attendance a
	where a.billing_module_id = 2
	and a.Start_Dt < convert(date, GETDATE())
	and a.Status_ID = 1
	and a.attendance_id  not in (select attendance_id from NHISClaims..Attendance)
	and a.attendance_id  not in (select attendance_id from NHISClaims..DeletedAttendance)
	
	--------- DETENSION ----------------
	update NightlyNHISTable set
		OPDIPDID = 3
	where AttendanceID in (select attendance_id from outcome_log where outcome_id = 3)
	and AttendanceID not in (select attendance_id from outcome_log where outcome_id = 2)
end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_process_nightly =====

CREATE proc [dbo].[sp_process_nightly]
as
begin

	/* update expired cards */
	update Patient_Cards
	set Status_ID = 3
	where End_Dt <= CONVERT(date, getdate())
	and Status_ID in (select Status_ID from Card_Status where Allow_Use = 1)
	and Payment_Mode_ID != 1
	
	/* update completed claims */
	update Attendance
	set Status_ID =	1
	where End_Dt <= CONVERT(date, getdate())
	and Status_ID in (select Status_ID from Attendance_Status where Has_Value = 1)
	and Status_ID ! = 1
	and OPD_IPD_ID = 1

	/* Admitted Cases Discharged */
	update attendance set 
		Status_ID  = 1
	where attendance_id in
	(select a.attendance_id
	from attendance a, Outcome o
	where a.Outcome_ID = o.Outcome_ID
	and o.io = 'O'
	and a.OPD_IPD_ID = 2 
	and a.Status_ID = 2)

	exec sp_PrepareNHISNightly
		
	exec sp_ExportNHISOPDClaims
	
	exec sp_ExportNHISIPDClaims
	
	exec sp_ExportNHISDETClaims
	
	--exec sp_export_nhis_opd_claims

	--exec sp_auto_update_nhis_detension

	--exec sp_inpatients_correct_dates

	--exec sp_inpatients_export
	
	update NHISClaims..attendance set
		 DateOfClaim = convert(date,dateadd(day,14,FirstVisit))
		,ClaimDate = convert(date,dateadd(day,14,FirstVisit))
	where FirstVisit > dateadd(day,-5,convert(date, getdate()))
	
	update NHISClaims..attendance set
		 DischargeDate = dateadd(day,1, convert(date,FirstVisit))
		,Duration = 1
	where FirstVisit > dateadd(day,-5,convert(date, getdate()))
	and attendance_id  in (select attendance_id from outcome_log where outcome_id = 3)

	update NHISClaims..attendance set
		 DischargeDate = a.End_Dt
		,Duration = datediff(day,a.start_dt,a.End_Dt)
	from NHISClaims..attendance n, HospitalBooks..attendance a
	where n.attendance_id = a.Attendance_ID
	and n.FirstVisit > dateadd(day,-5,convert(date, getdate()))
	and n.attendance_id  in (select attendance_id from outcome_log where outcome_id = 2)
	and n.attendance_id not in (select attendance_id from outcome_log where outcome_id = 3)
	
	exec sp_ExportCorpClaimsOPD
	
	exec sp_ExportCorpClaimsIPD
	
	insert CorpClaims..MiscellanousChargeTable(ClaimID,[date],Code,description,Qty, UnitCost, Guid)
	select 
		 ClaimID		= convert(varchar(50), att.attendance_id) + 'N'
		,[date]			= av.Service_Dt
		,Code			= s.Code
		,Description	= s.Description
		,Qty			= av.FrQ
		,amount			= av.Amt
		,Guid			= av.Guid
	from Attendance_Service av
		,Attendance			att
		,Service_List		s
		,Service_Category	c
	where av.Attendance_ID = att.Attendance_ID
	and av.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID	  = 5
	and att.Attendance_ID in (select attendance_id from CorpClaims..Attendance)
	and av.Guid not in (select Guid from CorpClaims..MiscellanousChargeTable)
	
	update CorpClaims..attendance set OPDTarrif = 0 where OPDTarrif != 0
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_qdept_list =====
create proc sp_qdept_list
as
begin
	select 
		 dept_id = convert(int, 0)
		,description = convert(varchar(300), '< All Departments >')
	union all
	select 
		 dept_id
		,description = convert(varchar(300), name)
	from qdepts
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_qlist_priority =====

create proc sp_qlist_priority
as
begin
	select
		 priority_id = priority_id
		,Description = description
	from qpriority
	order by sort_no asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_qlist_sessions =====
create proc sp_qlist_sessions
as
begin
	select
		 session_id = q.session_id
		,Description = q.Description
	from vw_qsessions q
	where is_enabled = 1
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_qsessions_add =====
CREATE proc [dbo].[sp_qsessions_add]
(
	 @description   sysname = ''
	,@flow_id		int		= 1
	,@session_id	bigint  = 0		out
	,@error_number	int     = 0		out
	,@error_message sysname = ''	out
)
as
begin
	declare @flag int = 0

	select @error_message = 'Successful !!!', @error_number = 0

	select 
		@flag = count(1)
	from vw_qsessions
	where is_enabled = 1
	and flow_id = @flow_id

	if (@flag > 0)
	begin
		select @error_message ='An Active Session Already Exist, End Active Sessions First', @error_number = -1
		return @error_number
	end

	if (@description = '')
	begin
		select @description = 'General Queue Session for ' + dbo.format$(GETDATE(),'dd/MMM/yyyy')
	end

	begin try
		insert into qsessions(description,flow_id) values (@description, @flow_id)
		set @session_id = scope_identity()
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_qsessions_end =====
create proc sp_qsessions_end
(
	 @session_id	bigint = 0
	,@error_number	int = 0			out
	,@error_message sysname = ''	out
)
as
begin
	declare @is_enabled bit

	select @error_message = 'Successful !!!', @error_number = 0

	if (@session_id = 0)
	begin
		select top 1
			@session_id = session_id
		from vw_qsessions
		where is_enabled = 1
	end

	select 
		@is_enabled = is_enabled
	from vw_qsessions
	where session_id = @session_id

	if (@is_enabled = 0)
	begin
		select @error_message ='Session is not Active', @error_number = -1
		return @error_number
	end

	begin try
		update qsessions set 
			 ending_date = getdate()
			,status_id = 1
		where session_id = @session_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_qsessions_view =====
create proc sp_qsessions_view
(@type varchar(15) = 'Active', @session_id bigint = 0)
as
begin

	if (@type = 'Active')
	begin
		select * from vw_qsessions 
		where is_enabled = 1
	end

	if (@type = 'Inactive')
	begin
		select * from vw_qsessions 
		where is_enabled = 0
	end

	if (@type = 'Session')
	begin
		select * from vw_qsessions 
		where session_id = @session_id
	end

	if (@type = 'All')
	begin
		select * from vw_qsessions 
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_qstep_depts_available_view =====
create proc sp_qstep_depts_available_view
(@queue_id numeric(30), @step_id int, @search varchar(100))
as
begin
	select
		 dept_id	 = qd.dept_id
		,description = qd.name
	from qflow_step_dept fd, qdepts qd
	where fd.dept_id = qd.dept_id
	and fd.branch_id = qd.branch_id
	and fd.branch_id = dbo.My_Branch_ID()
	and fd.step_id = @step_id
	and qd.name like '%' + @search + '%'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_qstep_depts_view =====
create proc sp_qstep_depts_view
(@step_id int, @search varchar(100)= '')
as
begin
	select
		 dept_id	 = qd.dept_id
		,description = qd.name
	from qflow_step_dept fd, qdepts qd
	where fd.dept_id = qd.dept_id
	and fd.branch_id = qd.branch_id
	and fd.branch_id = dbo.My_Branch_ID()
	and fd.step_id = @step_id
	and qd.name like '%' + @search + '%'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_patient_actions_view =====
CREATE proc sp_queue_patient_actions_view
(
	@queue_id		numeric(30)
)
as
begin
	select
		 history_id		= h.history_id
		,ActionTime		= dbo.format$(h.action_dt,'dd/MMM/yy hh:mm tt')
		,[Activity]		= h.[action]
		,Duration		= dbo.fn_get_waiting_time(q.create_dt, h.action_dt)
		,Dept			= d.name
		,[User]			= h.action_by
		,Patient	 = convert(varchar(300), 
							p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name 
							+ '  (' + p.Folder_No + ')'
							+ ' ('+ g.description + '  ' + dbo.get_age(p.birth_dt, q.create_dt) + ')')
	from queue_patients q, queue_patient_history h, qdepts d, patients p, Gender g
	where q.queue_id = h.queue_id
	and q.patient_id = p.Patient_ID
	and p.gender_id = g.gender_id
	and h.dept_id = d.dept_id
	and h.act	 ! = 'I'
	and h.queue_id= @queue_id
	order by h.history_id asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_patient_available_dept =====
CREATE proc sp_queue_patient_available_dept
(@queue_id numeric(30))
as
begin
	declare @session_id bigint, @dept_id int, @action varchar(500)

	select
			@dept_id		= q.dept_id
			,@session_id	= q.session_id
			,@action		= 'Re-Direct ' +  p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' +  p.Last_Name + ' To'
	from  queue_patients q, Patients p
	where q.patient_id = p.patient_id
	and q.queue_id = @queue_id

	select
		 dept_id
		,Naction	 = @action
		,description = name + ' (' + (select dbo.format#(count(1),'#') + '  Patients Waiting)'
									from queue_patients 
								where session_id = @session_id 
								and status_id = 3
								and dept_id = d.dept_id)
	from qdepts d
	where dept_id != @dept_id
	order by d.name


end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_patient_available_priority =====
create proc sp_queue_patient_available_priority
(@queue_id numeric(30))
as
begin
	declare @tbl table
	(id			 tinyint identity primary key
	,priority_id tinyint not null unique
	,description sysname not null unique)
	
	insert into @tbl(priority_id, description)
	select
		 priority_id = p.priority_id
		,description = p.description
	from qpriority p, queue_patients q
	where q.priority_id = p.priority_id
	and q.queue_id = @queue_id
	
	insert into @tbl(priority_id, description)
	select
		priority_id
		,description
	from qpriority
	where priority_id not in (select priority_id from @tbl)
	order by priority_id

	select
		 priority_id
		,description
	from @tbl
	order by id

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_patient_comments_add =====
create proc sp_queue_patient_comments_add
(
	 @queue_id		numeric(30)
	,@comment		varchar(500)
	,@error_number	int			 = 0	out
	,@error_message sysname		 = ''	out
)
as
begin

	select 
		 @error_number = 0
		,@error_message = ''

	begin try
		insert into queue_patient_comments(queue_id,comment) values (@queue_id, @comment)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_patient_comments_view =====
create proc sp_queue_patient_comments_view
(
	@queue_id		numeric(30)
)
as
begin
	select
		queue_id
		,comment = convert(varchar(600),			  
					 create_by + ': '
					+ comment + '    '
					+ dbo.format$(create_dt,'dd/MMM/yy hh:mm tt'))
	from queue_patient_comments
	where queue_id = @queue_id
	order by queue_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_patient_complete =====
create proc sp_queue_patient_complete
(
	 @queue_id		numeric(30)
	,@error_number	int			 = 0	out
	,@error_message sysname		 = ''	out
)
as
begin
	declare @flag int = 0, @session_id bigint, @status_id tinyint

	select 
		 @error_message = 'Successful !!!'
		,@error_number = 0

	begin try
		update queue_patients set
		 status_id = 1
		,dept_id = dbo.get_dept_id(default)
		,action = '''' + system_user + '''' + ' Completed/Ended Patient Queue Processing'
		where queue_id = @queue_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_patient_pick =====
CREATE proc [dbo].[sp_queue_patient_pick]
(
	 @queue_id		numeric(30)
	,@error_number	int			 = 0	out
	,@error_message sysname		 = ''	out
)
as
begin
	declare @flag int = 0, @session_id bigint
	select @error_message = 'Successful !!!', @error_number = 0

	select 
		@session_id = session_id
	from queue_patients
	where queue_id = @queue_id

	select 
		@flag = count(1)
	from queue_patients
	where session_id = @session_id
	and status_id = 2
	and action_by = system_user

	if (@flag != 0)
	begin
		select @error_number = -1 , @error_message = 'A Patient Is Already Picked !!'
		return @error_number
	end

	begin try
		update queue_patients set
		status_id = 2
		,action = '''' + system_user + '''' + ' Picked Patient for Processing'
		,dept_id = dbo.get_dept_id(default)
		where queue_id = @queue_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_patient_redirect =====
CREATE proc sp_queue_patient_redirect
(
	 @queue_id		numeric(30)
	,@dept_id		int
	,@priority_id	tinyint		 = null
	,@error_number	int			 = 0	out
	,@error_message sysname		 = ''	out
)
as
begin
	declare @flag int = 0, @action varchar(500), @q_Priority_id tinyint, @p_desc sysname
	select @error_message = 'Successful !!!', @error_number = 0

	select 
		@q_Priority_id = priority_id
	from queue_patients 
	where queue_id = @queue_id

	set @priority_id = isnull(@priority_id, @q_Priority_id)

	select 
		@p_desc = description
	from qpriority
	where priority_id = @priority_id


		select
			@action =  case when @priority_id = @q_Priority_id 
						then '''' + system_user + '''' + ' Re-Directed Patient to ' + q.name + ' For Further Processing'
						else '''' + system_user + ''''  +  ' Re-Directed Patient to ' + q.name + ' as ' + @p_desc
						end
		from qdepts q
		where dept_id = @dept_id


	begin try
		update queue_patients set
		 status_id	= 3
		,action		= @action
		,dept_id	= @dept_id
		,priority_id = @priority_id
		where queue_id = @queue_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_patients_add =====
CREATE proc sp_queue_patients_add
(
	 @session_id	bigint			= null
	,@patient_id	int
	,@priority_id	tinyint			= null
	,@queue_id		numeric(30)				out
	,@ticket_no		int				= 0		out
	,@error_number	int				= 0		out
	,@error_message sysname			= ''	out
)
as
begin
	declare 
		 @action	varchar(500)
		,@flag		int = 0


	select 
		 @error_number = 0
		,@error_message = ''
		,@action = '''' + system_user + '''' + ' Added Patient to Queue at ' + name + ' Dept.'
		,@session_id = isnull(@session_id, dbo.get_session_id())
		,@priority_id = isnull(@priority_id, 2)
	from qdepts
	where dept_id =  dbo.get_dept_id(default)
		
	if (@session_id is null)
	begin
		select @error_number = -100 , @error_message = 'No Queue Session Available !!'
		return @error_number
	end

	select
		@flag = count(1)
	from qsessions q, qstatus s
	where q.status_id = s.status_id
	and s.is_enabled = 1
	and q.branch_id = dbo.my_branch_id()

	if (@flag = 0)
	begin
		select @error_message ='Session Is Not Valid !!!', @error_number = -101
		return @error_number
	end

	select 
		@flag = count(1)
	from queue_patients
	where session_id = @session_id
	and patient_id = @patient_id

	if (@flag ! = 0)
	begin
		select @error_message ='Patient Is Already Queued !!', @error_number = -102
		return @error_number	
	end


	select
		@flag = count(1)
	from Attendance a, Attendance_Status s
	where a.Status_ID = s.Status_ID
	and a.Patient_ID = @patient_id
	and s.Allow_Update = 1

	if (@flag = 0)
	begin
		select @error_message ='Patient Has No Pending Attendance !!, Create One First', @error_number = -103
		return @error_number	
	end


	select @ticket_no =  count(1) + 1 from queue_patients where session_id = @session_id

	begin try
		insert into queue_patients(session_id,patient_id, action, ticket_no) values
		(@session_id,@patient_id, @action, @ticket_no)
	select @queue_id = scope_identity()
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_patients_my_picked_view =====

CREATE proc sp_queue_patients_my_picked_view
as
begin
		select
			 queue_id	 = q.queue_id
			,TicketNo	 = q.ticket_no
			,Patient	 = convert(varchar(300), 
							p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name 
							+ '  (' + p.Folder_No + ')'
							+ ' ('+ g.description + '  ' + dbo.get_age(p.birth_dt, q.create_dt) + ')'
							)
			,Priority	 = qt.description
			,Action		 = q.action
			,Status		 = qs.description
			,Dept		 = qd.name
			,WaitingTime = dbo.fn_get_waiting_time(q.action_dt, getdate())
			,btn1		 = convert(sysname,'Comment')
			,btn2		 = convert(sysname,'Re-Direct')
			,btn3		 = convert(sysname,'Complete')
			,Alert		 = dbo.fn_get_patient_alert(p.patient_id)
		from queue_patients q, patients p, Gender g, qpriority qt, qstatus qs, qdepts qd
		where q.patient_id = p.patient_id
		and p.gender_id = g.gender_id
		and q.priority_id = qt.priority_id
		and q.status_id = qs.status_id
		and q.dept_id = qd.dept_id
		and q.queue_id = dbo.get_my_picked_queue_id()
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_patients_view =====

CREATE proc sp_queue_patients_view
(@session_id bigint = null, @spectacle_id tinyint, @search sysname = '')
as
begin
	declare @dept_id	int =  dbo.get_dept_id(default)
	set @session_id = isnull(@session_id, dbo.get_session_id())

	if (@spectacle_id = 0)
	begin
		select
			 queue_id	 = q.queue_id
			,TicketNo	 = q.ticket_no
			,Patient	 = convert(varchar(300), 
							p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name 
							+ '  (' + p.Folder_No + ')'
							+ ' ('+ g.description + '  ' + dbo.get_age(p.birth_dt, q.create_dt) + ')'
							)
			,Priority	 = qt.description
			,Action		 = q.action
			,Status		 = qs.description
			,Dept		 = qd.name
			,WaitingTime = dbo.fn_get_waiting_time(q.action_dt, getdate())
			,btn1		 = convert(sysname,'Comment')
			,btn2		 = convert(sysname,'Re-Direct')
			,btn3		 = convert(sysname,'Complete')
			,Alert		 = dbo.fn_get_patient_alert(p.patient_id)
		from queue_patients q, patients p, Gender g, qpriority qt, qstatus qs, qdepts qd
		where q.patient_id = p.patient_id
		and p.gender_id = g.gender_id
		and q.priority_id = qt.priority_id
		and q.status_id = qs.status_id
		and q.dept_id = qd.dept_id
		and q.session_id = @session_id
		and q.dept_id = @dept_id
		and q.status_id = 2
		and q.action_by = system_user
		and ((p.folder_no like '%' + @search + '%')
			or
			(p.First_Name + isnull(' ' + p.Middle_Name,'') + p.Last_Name like '%' + @search + '%'))
		order by q.priority_id asc, q.history_id asc
	end

	if (@spectacle_id = 1)
	begin
		select
			 queue_id	 = q.queue_id
			,TicketNo	 = q.ticket_no
			,Patient	 = convert(varchar(300), 
							p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name 
							+ '  (' + p.Folder_No + ')'
							+ ' ('+ g.description + '  ' + dbo.get_age(p.birth_dt, q.create_dt) + ')'
							)
			,Priority	 = qt.description
			,Action		 = q.action
			,Status		 = qs.description
			,Dept		 = qd.name
			,WaitingTime = dbo.fn_get_waiting_time(q.action_dt, getdate())
			,btn1		 = convert(sysname,'Pick')
			,btn2		 = convert(sysname,'Re-Direct')
			,btn3		 = convert(sysname,'Complete')
			,Alert		 = dbo.fn_get_patient_alert(p.patient_id)
		from queue_patients q, patients p, Gender g, qpriority qt, qstatus qs, qdepts qd
		where q.patient_id = p.patient_id
		and p.gender_id = g.gender_id
		and q.priority_id = qt.priority_id
		and q.status_id = qs.status_id
		and q.dept_id = qd.dept_id
		and q.session_id = @session_id
		and q.dept_id = @dept_id
		and q.status_id = 3
		and ((p.folder_no like '%' + @search + '%')
			or
			(p.First_Name + isnull(' ' + p.Middle_Name,'') + p.Last_Name like '%' + @search + '%'))
		order by q.priority_id asc, q.history_id asc
	end

	if (@spectacle_id = 2)
	begin
		select
			 queue_id	 = q.queue_id
			,TicketNo	 = q.ticket_no
			,Patient	 = convert(varchar(300), 
							p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name 
							+ '  (' + p.Folder_No + ')'
							+ ' ('+ g.description + '  ' + dbo.get_age(p.birth_dt, q.create_dt) + ')'
							)
			,Priority	 = qt.description
			,Action		 = q.action
			,Status		 = qs.description
			,Dept		 = qd.name
			,WaitingTime = dbo.fn_get_waiting_time(q.action_dt, getdate())
			,btn1		 = convert(sysname,'Pick')
			,btn2		 = convert(sysname,'Re-Direct')
			,btn3		 = convert(sysname,'Complete')
			,Alert		 = dbo.fn_get_patient_alert(p.patient_id)
		from queue_patients q, patients p, Gender g, qpriority qt, qstatus qs, qdepts qd
		where q.patient_id = p.patient_id
		and p.gender_id = g.gender_id
		and q.priority_id = qt.priority_id
		and q.status_id = qs.status_id
		and q.dept_id = qd.dept_id
		and q.session_id = @session_id
		and q.dept_id != @dept_id
		and q.status_id not in (1,2)
		and q.queue_id in (select distinct
							p.queue_id
						 from queue_patients p, queue_patient_history h
						 where p.queue_id = h.queue_id
						 and p.session_id = @session_id
						 and h.dept_id = @dept_id)
		and ((p.folder_no like '%' + @search + '%')
			or
			(p.First_Name + isnull(' ' + p.Middle_Name,'') + p.Last_Name like '%' + @search + '%'))
		order by q.priority_id asc, q.history_id asc
	end

	if (@spectacle_id = 3)
	begin
		select
			 queue_id	 = q.queue_id
			,TicketNo	 = q.ticket_no
			,Patient	 = convert(varchar(300), 
							p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name 
							+ '  (' + p.Folder_No + ')'
							+ ' ('+ g.description + '  ' + dbo.get_age(p.birth_dt, q.create_dt) + ')'
							)
			,Priority	 = qt.description
			,Action		 = q.action
			,Status		 = qs.description
			,Dept		 = qd.name
			,WaitingTime = dbo.fn_get_waiting_time(q.action_dt, getdate())
			,btn1		 = convert(sysname,'Pick')
			,btn2		 = convert(sysname,'Comment')
			,btn3		 = convert(sysname,'.....')
			,Alert		 = dbo.fn_get_patient_alert(p.patient_id)
		from queue_patients q, patients p, Gender g, qpriority qt, qstatus qs, qdepts qd
		where q.patient_id = p.patient_id
		and p.gender_id = g.gender_id
		and q.priority_id = qt.priority_id
		and q.status_id = qs.status_id
		and q.dept_id = qd.dept_id
		and q.session_id = @session_id
		and q.status_id = 1
		and ((p.folder_no like '%' + @search + '%')
			or
			(p.First_Name + isnull(' ' + p.Middle_Name,'') + p.Last_Name like '%' + @search + '%'))
		order by q.priority_id asc, q.history_id asc
	end

	if (@spectacle_id = 4)
	begin
		select
			 queue_id	 = q.queue_id
			,TicketNo	 = q.ticket_no
			,Patient	 = convert(varchar(300), 
							p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name 
							+ '  (' + p.Folder_No + ')'
							+ ' ('+ g.description + '  ' + dbo.get_age(p.birth_dt, q.create_dt) + ')'
							)
			,Priority	 = qt.description
			,Action		 = q.action
			,Status		 = qs.description
			,Dept		 = qd.name
			,WaitingTime = dbo.fn_get_waiting_time(q.action_dt, getdate())
			,btn1		 = convert(sysname,'Pick')
			,btn2		 = convert(sysname,'Comment')
			,btn3		 = convert(sysname,'.....')
			,Alert		 = dbo.fn_get_patient_alert(p.patient_id)
		from queue_patients q, patients p, Gender g, qpriority qt, qstatus qs, qdepts qd
		where q.patient_id = p.patient_id
		and p.gender_id = g.gender_id
		and q.priority_id = qt.priority_id
		and q.status_id = qs.status_id
		and q.dept_id = qd.dept_id
		and q.session_id = @session_id
		and ((p.folder_no like '%' + @search + '%')
			or
			(p.First_Name + isnull(' ' + p.Middle_Name,'') + p.Last_Name like '%' + @search + '%'))
		order by q.priority_id asc, q.history_id asc
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_remarks_view =====
CREATE proc sp_queue_remarks_view
(@queue_id numeric(30))
as
begin
	select 
		 log_id = l.log_id
		,Description = dbo.format$(l.log_date,'dd/MMM/yy hh:mm tt') + '  ' + l.log_user + '  at ' + d.name + ' - ' + l.remarks
	from queue_log l, dbo.fn_queue_remarks(@queue_id) f, qdepts d
	where l.log_id = f.log_id
	and d.dept_id = l.dept_id
	order by l.log_id desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_spectacles_view =====
CREATE proc sp_queue_spectacles_view
(@session_id bigint = null)
as
begin
	declare 
		  @qwaite		varchar(50)
		 ,@qattend		varchar(50)
		 ,@qprocessed	varchar(50)
		 ,@qcompleted	varchar(50)
		 ,@qtotal		varchar(50)
		 ,@dept_id		int =  dbo.get_dept_id(default)

		set @session_id = isnull(@session_id, dbo.get_session_id())

		select 
			@qattend = dbo.format#(count(1),'#')
		from queue_patients
		where session_id = @session_id
		and status_id = 2
		and dept_id = @dept_id

		select 
			@qwaite = dbo.format#(count(1),'#')
		from queue_patients
		where session_id = @session_id
		and status_id = 3
		and dept_id = @dept_id


		select 
			@qcompleted = dbo.format#(count(1),'#')
		from queue_patients
		where session_id = @session_id
		and status_id = 1

		select 
			@qprocessed = dbo.format#(count(1),'#')
		from queue_patients
		where session_id = @session_id
		and status_id not in (1,2)
		and dept_id ! = @dept_id
		and queue_id in (select distinct
							p.queue_id
						 from queue_patients p, queue_patient_history h
						 where p.queue_id = h.queue_id
						 and p.session_id = @session_id
						 and h.dept_id = @dept_id)

		select 
			@qtotal = dbo.format#(count(1),'#')
		from queue_patients
		where session_id = @session_id

		select 
			 spectacle_id	= s.spectacle_id
			,spectacle		= convert(varchar(300), 'Processing ' + s.description)
			,qSession		= q.description
			,description	= s.description + ' ('
							+ (case s.spectacle_id 
								when 0 then @qattend
								when 1 then @qwaite
								when 2 then @qprocessed
								when 3 then @qcompleted
								when 4 then @qtotal
								end)
							+ ')'
		from queue_spectacles s, qsessions q
		where q.session_id = @session_id
		order by 1


end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queue_steps_next_view =====
CREATE proc sp_queue_steps_next_view
(@step_id int)
as
begin
	select
		 step_id	 = s.step_id
		,description = 'Redirect to ' + s.description 
	from qflow_step_settings qs, qflow_steps s
	where qs.nstep_id = s.step_id
	and qs.step_id = @step_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queues_add =====
CREATE proc sp_queues_add
(
	 @session_id	bigint
	,@name			sysname
	,@priority_id	tinyint			= null
	,@remarks		varchar(300)	=  null
	,@queue_id		numeric(30)		out
	,@ticket_no		int				out
	,@error_number	int = 0			out
	,@error_message sysname = ''	out
)
as
begin


	declare 
		 @step_id		int
		,@flow_id		int
		,@is_enabled	bit = 0
		,@flag			int = 0	
		,@dept_id		int	= dbo.get_dept_id(default)
		,@dbranch_id	int

	select @error_message = 'Successful !!!', @error_number = 0

	if (@dept_id is null)
	begin
		select @error_message ='User does not belong to any department', @error_number = -1
		return @error_number
	end

	select
		@flag = count(1)
	from qdepts
	where dept_id = @dept_id
	and branch_id = dbo.My_Branch_ID()

	if (@flag = 0)
	begin
		select @error_message ='Dept. does not exist for user branch', @error_number = -2
		return @error_number
	end

	select 
		@flag = count(1)
	from vw_qsessions
	where session_id = @session_id

	if (@flag = 0)
	begin
		select @error_message ='Session does not exist for branch', @error_number = -3
		return @error_number
	end

	select
		@flag = count(1)
	from qsessions
	where session_id = @session_id
	and branch_id = dbo.My_Branch_ID()

	if (@flag = 0)
	begin
		select @error_message ='Session does not belong to user branch', @error_number = -4
		return @error_number
	end

	select 
		@is_enabled = is_enabled
	from vw_qsessions
	where session_id = @session_id

	if (@is_enabled = 0)
	begin
		select @error_message ='Session is not Active, Action Failed !', @error_number = -5
		return @error_number
	end

	select 
		@step_id = step_id
	from qflow_steps qf, qsessions qs
	where qf.flow_id = qs.flow_id
	and qf.step_no = 1
	and qs.session_id = @session_id


	if (@step_id is null)
	begin
		select @error_message ='Flow does not have Step 1 !', @error_number = -6
		return @error_number
	end

	set @name = ltrim(rtrim(@name))

	if (@name is null)
	begin
		select @error_message ='Invalid Name value', @error_number = -7
		return @error_number
	end

	select
		@flag = count(1)
	from queues
	where session_id = @session_id
	and name = @name

	if (@flag > 0)
	begin
		select @error_message ='Name Exists in this Queue Session', @error_number = -8
		return @error_number
	end

	select 
		@ticket_no =  count(1)
	from queues
	where session_id = @session_id

	set @ticket_no = @ticket_no + 1
	
	select 
		 @flow_id = flow_id
		,@priority_id = isnull(@priority_id,2)
	from qsessions
	where session_id = @session_id

	begin try
		insert into queues(name,priority_id,flow_id, step_id,remarks, ticket_no, session_id) values 
						 (@name, @priority_id, @flow_id, @step_id, @remarks, @ticket_no, @session_id)
		set @queue_id = scope_identity()
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queues_pick =====
CREATE proc sp_queues_pick
(
	 @queue_id		numeric(30)
	,@error_number	int			 = 0	out
	,@error_message sysname		 = ''	out
)
as
begin
	declare @flag int = 0
	select @error_message = 'Successful !!!', @error_number = 0

	select 
		@flag = count(1)
	from queues q, qstatus s
	where q.status_id = s.status_id 
	and queue_id = @queue_id
	and s.is_enabled = 1
	and q.branch_id = dbo.My_Branch_ID()

	if (@flag = 0)
	begin
		select @error_message ='Queue is not active for Picking', @error_number = -1
		return @error_number
	end

		select 
			@flag =  count(1)
		from queues q, qsessions qs
		,qpriority p ,qstatus s, qstatus qss
		where q.session_id = qs.session_id
		and q.priority_id = p.priority_id
		and q.status_id = s.status_id
		and qs.status_id = qss.status_id
		and qss.is_enabled = 1
		and q.branch_id = dbo.My_Branch_ID()
		and q.dept_id = dbo.get_dept_id(default)
		and q.operator = system_user

	if (@flag > 0)
	begin
		select @error_message ='You are already processing an Item', @error_number = -1
		return @error_number
	end

	begin try
		update queues set 
			  status_id = 2
			 ,operator = system_user
		where queue_id = @queue_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queues_picked =====
CREATE proc sp_queues_picked
as
begin
		select
			 queue_id	 = q.queue_id
			,Customer	 = 'Currently Attending To: ' + convert(varchar(300), right('000' + convert(varchar(10), q.ticket_no),3) + ' - ' + q.name)
			,WaitingTime = dbo.fn_get_waiting_time(q.qdate, getdate())
			,StepTime	 = dbo.fn_get_waiting_time(dbo.get_queues_last_act_date(q.queue_id), getdate())
			,Priority	 = p.description
			,Status		 = s.description + ' ' + fs.description + ' at ' + d.name + ' Dept.'
			,Command1	 = convert(sysname, 'Process')
			,Command2	 = convert(sysname, 'Redirect')
			,Color		 = c.description
			,TicketNo	 = q.ticket_no
			,CustomerName = q.name
			,step_id	  = q.step_id
		from queues q, qsessions qs
		,qpriority p, qcolors c, qflow_steps fs
		,qstatus s, qstatus qss, qdepts d
		where q.session_id = qs.session_id
		and q.priority_id = p.priority_id
		and p.color_id = c.color_id
		and q.status_id = s.status_id
		and qs.status_id = qss.status_id
		and q.dept_id = d.dept_id
		and q.step_id = fs.step_id
		and qss.is_enabled = 1
		and q.branch_id = dbo.My_Branch_ID()
		and q.dept_id = dbo.get_dept_id(default)
		and q.operator = system_user
		order by q.priority_id, q.ticket_no
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queues_picked_history =====
create proc sp_queues_picked_history
(@queue_id numeric(30))
as
begin
	select
		 log_id		= l.log_id
		,DateFrm	= dbo.format$(l.log_date,'dd/MMM/yy hh:mm tt')
		,DateTo		 = (select 
							dbo.format$(isnull(min(log_date),getdate()),'dd/MMM/yy hh:mm tt')
						from queue_log ql 
						where ql.queue_id = @queue_id
						and (ql.u_status_id = 1 or ql.u_step_id = 1 or ql.u_dept_id = 1)
						and ql.log_id > l.log_id)
		,Duration = dbo.fn_get_waiting_time(l.log_date
							,(select isnull(min(log_date),getdate())
						from queue_log ql 
						where ql.queue_id = @queue_id
						and (ql.u_status_id = 1 or ql.u_step_id = 1 or ql.u_dept_id = 1)
						and ql.log_id > l.log_id))
		,Action		=  s.description + '  ' + p.description + ' at ' + d.name + ' Dept.'
		,Operator	= l.log_user
	from queue_log l, qdepts d, qflow_steps p, qstatus s
	where l.dept_id = d.dept_id
	and l.step_id = p.step_id
	and l.status_id = s.status_id
	and l.queue_id = @queue_id
	and (l.u_status_id = 1 or l.u_step_id = 1 or l.u_dept_id = 1)
	order by log_id desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queues_update_priority =====

create proc sp_queues_update_priority
(
	 @queue_id		numeric(30)
	,@priority_id	tinyint
	,@error_number	int			 = 0	out
	,@error_message sysname		 = ''	out
)
as
begin
	declare @flag int = 0

	select @error_message = 'Successful !!!', @error_number = 0

	select 
		@flag = count(1)
	from queues q, qstatus s
	where q.status_id = s.status_id 
	and queue_id = @queue_id
	and s.is_enabled = 1
	and q.branch_id = dbo.My_Branch_ID()

	if (@flag = 0)
	begin
		select @error_message ='Queue is not active for Priority Change', @error_number = -1
		return @error_number
	end

	begin try
		update queues set 
			 priority_id = @priority_id
		where queue_id = @queue_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queues_update_remarks =====

create proc sp_queues_update_remarks
(
	 @queue_id		numeric(30)
	,@remarks		varchar(300)
	,@error_number	int			 = 0	out
	,@error_message sysname		 = ''	out
)
as
begin
	declare @flag int = 0
	select @error_message = 'Successful !!!', @error_number = 0

	select 
		@flag = count(1)
	from queues
	where queue_id = @queue_id
	and branch_id = dbo.My_Branch_ID()

	if (@flag = 0)
	begin
		select @error_message ='Queue is not active for Update Remarks', @error_number = -1
		return @error_number
	end

	begin try
		update queues set 
		remarks = @remarks
		where queue_id = @queue_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queues_update_status =====

create proc sp_queues_update_status
(
	 @queue_id		numeric(30)
	,@status_id		tinyint
	,@error_number	int			 = 0	out
	,@error_message sysname		 = ''	out
)
as
begin
	declare @flag int = 0

	select @error_message = 'Successful !!!', @error_number = 0

	select 
		@flag = count(1)
	from queues q, qstatus s
	where q.status_id = s.status_id 
	and queue_id = @queue_id
	--and s.is_enabled = 1
	and q.branch_id = dbo.My_Branch_ID()

	if (@flag = 0)
	begin
		select @error_message ='Queue is not active for Priority Change', @error_number = -1
		return @error_number
	end

	begin try
		update queues set 
			 status_id = @status_id
		where queue_id = @queue_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queues_update_step =====

create proc sp_queues_update_step
(
	 @queue_id		numeric(30)
	,@step_id		int
	,@dept_id		int			 = 0
	,@error_number	int			 = 0	out
	,@error_message sysname		 = ''	out
)
as
begin
	declare @flag int = 0

	select @error_message = 'Successful !!!', @error_number = 0

	if (@dept_id = 0)
	begin
		select top 1
			@dept_id = dept_id
		from qflow_step_dept
		where step_id = @step_id
		and branch_id = dbo.My_Branch_ID()
	end

	select 
		@flag = count(1)
	from qflow_step_dept
	where step_id = @step_id
	and branch_id = dbo.My_Branch_ID()
	and dept_id = @dept_id

	if (@flag = 0)
	begin
		select @error_message ='Dept does not exist for step', @error_number = -1
		return @error_number
	end

	select 
		@flag = count(1)
	from queues q, qstatus s
	where q.status_id = s.status_id 
	and queue_id = @queue_id
	and s.is_enabled = 1
	and q.branch_id = dbo.My_Branch_ID()

	if (@flag = 0)
	begin
		select @error_message ='Queue is not active for Step update', @error_number = -1
		return @error_number
	end

	begin try
		update queues set 
			  step_id = @step_id
			 ,status_id = 3
			 ,dept_id  = @dept_id
			 ,operator = null
		where queue_id = @queue_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_queues_view =====

CREATE proc sp_queues_view
(@option sysname = 'All', @id numeric(30) = 0, @search sysname = '')
as
begin

	if(@option = 'All')
	begin
		select
			 queue_id	 = q.queue_id
			,Customer = convert(varchar(300), right('000' + convert(varchar(10), q.ticket_no),3) + ' - ' + q.name)
			,WaitingTime = dbo.fn_get_waiting_time(q.qdate, getdate())
			,Priority	 = p.description
			,Status		 = s.description + ' ' + fs.description + ' at ' + d.name + ' Dept.'
			,Command1	 = convert(sysname, 'Process')
			,Command2	 = convert(sysname, 'Redirect')
			,Color		 = c.description
		from queues q, qsessions qs
		,qpriority p, qcolors c, qflow_steps fs
		,qstatus s, qstatus qss, qdepts d
		where q.session_id = qs.session_id
		and q.priority_id = p.priority_id
		and p.color_id = c.color_id
		and q.status_id = s.status_id
		and qs.status_id = qss.status_id
		and q.dept_id = d.dept_id
		and q.step_id = fs.step_id
		and qss.is_enabled = 1
		and q.branch_id = dbo.My_Branch_ID()
		and q.name like '%' + @search + '%'
		order by q.priority_id, q.ticket_no
	end

	if(@option = 'Viscible')
	begin
		select
			 queue_id	 = q.queue_id
			,Customer = convert(varchar(300), right('000' + convert(varchar(10), q.ticket_no),3) + ' - ' + q.name)
			,WaitingTime = dbo.fn_get_waiting_time(q.qdate, getdate())
			,Priority	 = p.description
			,Status		 = s.description + ' ' + fs.description + ' at ' + d.name + ' Dept.'
			,Command1	 = convert(sysname, 'Process')
			,Command2	 = convert(sysname, 'Redirect')
			,Color		 = c.description
		from queues q, qsessions qs
		,qpriority p, qcolors c, qflow_steps fs
		,qstatus s, qstatus qss, qdepts d
		where q.session_id = qs.session_id
		and q.priority_id = p.priority_id
		and p.color_id = c.color_id
		and q.status_id = s.status_id
		and qs.status_id = qss.status_id
		and q.dept_id = d.dept_id
		and q.step_id = fs.step_id
		and qss.is_enabled = 1
		and q.branch_id = dbo.My_Branch_ID()
		and q.dept_id = dbo.get_dept_id(default)
		and q.operator is null
		and q.name like '%' + @search + '%'
		order by q.priority_id, q.ticket_no
	end


	if(@option = 'Picked')
	begin
		select
			 queue_id	 = q.queue_id
			,Customer = convert(varchar(300), right('000' + convert(varchar(10), q.ticket_no),3) + ' - ' + q.name)
			,WaitingTime = dbo.fn_get_waiting_time(q.qdate, getdate())
			,Priority	 = p.description
			,Status		 = s.description + ' ' + fs.description + ' at ' + d.name + ' Dept.'
			,Command1	 = convert(sysname, 'Process')
			,Command2	 = convert(sysname, 'Redirect')
			,Color		 = c.description
		from queues q, qsessions qs
		,qpriority p, qcolors c, qflow_steps fs
		,qstatus s, qstatus qss, qdepts d
		where q.session_id = qs.session_id
		and q.priority_id = p.priority_id
		and p.color_id = c.color_id
		and q.status_id = s.status_id
		and qs.status_id = qss.status_id
		and q.dept_id = d.dept_id
		and q.step_id = fs.step_id
		and qss.is_enabled = 1
		and q.branch_id = dbo.My_Branch_ID()
		and q.dept_id = dbo.get_dept_id(default)
		and q.operator = system_user
		and q.name like '%' + @search + '%'
		order by q.priority_id, q.ticket_no
	end

	if(@option = 'QueueID')
	begin
		select
			 queue_id	 = q.queue_id
			,Customer = convert(varchar(300), right('000' + convert(varchar(10), q.ticket_no),3) + ' - ' + q.name)
			,WaitingTime = dbo.fn_get_waiting_time(q.qdate, getdate())
			,Priority	 = p.description
			,Status		 = s.description + ' ' + fs.description + ' at ' + d.name + ' Dept.'
			,Command1	 = convert(sysname, 'Process')
			,Command2	 = convert(sysname, 'Redirect')
			,Color		 = c.description
		from queues q, qsessions qs
		,qpriority p, qcolors c, qflow_steps fs
		,qstatus s, qstatus qss, qdepts d
		where q.session_id = qs.session_id
		and q.priority_id = p.priority_id
		and p.color_id = c.color_id
		and q.status_id = s.status_id
		and qs.status_id = qss.status_id
		and q.dept_id = d.dept_id
		and q.step_id = fs.step_id
		and qss.is_enabled = 1
		and q.branch_id = dbo.My_Branch_ID()
		and q.queue_id = @id
	end

	if(@option = 'TicketNo')
	begin
		select
			 queue_id	 = q.queue_id
			,Customer = convert(varchar(300), right('000' + convert(varchar(10), q.ticket_no),3) + ' - ' + q.name)
			,WaitingTime = dbo.fn_get_waiting_time(q.qdate, getdate())
			,Priority	 = p.description
			,Status		 = s.description + ' ' + fs.description + ' at ' + d.name + ' Dept.'
			,Command1	 = convert(sysname, 'Process')
			,Command2	 = convert(sysname, 'Redirect')
			,Color		 = c.description
		from queues q, qsessions qs
		,qpriority p, qcolors c, qflow_steps fs
		,qstatus s, qstatus qss, qdepts d
		where q.session_id = qs.session_id
		and q.priority_id = p.priority_id
		and p.color_id = c.color_id
		and q.status_id = s.status_id
		and qs.status_id = qss.status_id
		and q.dept_id = d.dept_id
		and q.step_id = fs.step_id
		and qss.is_enabled = 1
		and q.branch_id = dbo.My_Branch_ID()
		and q.ticket_no = @id
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_re_extract_nhis_claim_drugs =====

create proc sp_re_extract_nhis_claim_drugs
(@form_id bigint)
as
begin

		declare @tran_log_id bigint

		select 
			@tran_log_id = a.Tran_Log_ID
		from Attendance a, nhis_claims c
		where a.Attendance_ID = c.attendance_id
		and c.form_id = @form_id
		
		
		/* clear existing drugs */
		delete from nhis_claim_drugs
		where form_id = @form_id

	
		/* insert drugs */
		insert into nhis_claim_drugs(form_id,[date],code,description,quantity,unitcost,totalcost,dosage)
		select 
			 form_id = @form_id
			,[date] = prd.Issue_Dt
			,Code = pty.Code
			,Description = convert(varchar(200),pty.Name)
			,quantity = sum(prd.Qty)
			,unitcost = sum(prd.Unit_Amt)
			,totalcost = sum(prd.Net_Amt)
			,dosage = isnull(prd.usage, '---')
		from Item_Tran_Details_2 prd, Invoice_Items inv, Product_Packages pkg, Product_Types pty
		where prd.Invoice_Item_ID = inv.Invoice_Item_ID
		and inv.Product_Package_ID = pkg.Product_Package_ID
		and pkg.Product_Type_ID = pty.Product_Type_ID
		and prd.Tran_Log_ID = @tran_log_id
		group by prd.Issue_Dt, pty.Code, convert(varchar(200),pty.Name), isnull(prd.usage, '---')
		
end
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_referral_facility_add =====

create proc sp_referral_facility_add
(@description varchar(300), @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		insert into referral_facility(description) values (@description)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_referral_facility_delete =====

create proc sp_referral_facility_delete
(@facility_id int, @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		delete from referral_facility where facility_id = @facility_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_referral_facility_update =====

create proc sp_referral_facility_update
(@facility_id int, @description varchar(300), @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update referral_facility set description = @description where facility_id = @facility_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_referral_facility_view =====

create proc sp_referral_facility_view
(@search varchar(100) = '')
as
begin
	select
		 facility_id
		,description
		,btnModify = convert(varchar(50),'Modify')
		,btnDelete = convert(varchar(50),'Delete')
	from referral_facility
	where description like '%' + @search + '%'
	order by description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_ATTENDANCE_2 =====





CREATE PROC [dbo].[SP_REGISTER_ATTENDANCE]
(@CARD_ID BIGINT,@OPD_IPD_ID TINYINT, @Attendance_Type_ID SMALLINT
,@START_DATE DATE, @START_TIME TIME, @ATTENDANCE_ID BIGINT OUTPUT)
AS
BEGIN

/*
DECLARE  @ALLOW_CARD_USE BIT, @ACTIVE_CLAIMS_COUNT INT, @CARD_EXPIRY_DT DATE

	SELECT 
		 @ALLOW_CARD_USE = CS.Allow_Use
		,@CARD_EXPIRY_DT = CD.End_Dt
	FROM Patient_Cards CD, Card_Status CS 
	WHERE CD.Status_ID = CS.Status_ID
	AND CD.Card_ID = @CARD_ID

	IF (@ALLOW_CARD_USE = 0)
	BEGIN
		RAISERROR('Card Status Does not permit use, Action Failed!!!', 16,1)
		SET @ATTENDANCE_ID = 0
		RETURN 
	END

	IF (@CARD_EXPIRY_DT < DBO.Today())
	BEGIN
		RAISERROR('Card Expired, Action Failed!!!', 16,1)
		SET @ATTENDANCE_ID = 0
		RETURN 
	END
	
	SELECT 
		@ACTIVE_CLAIMS_COUNT = COUNT(1) 
	FROM Attendance A,Attendance_Status S 
	WHERE  A.Status_ID = S.Status_ID
	AND A.Card_ID = @CARD_ID
	AND S.Allow_Update = 1

	IF(@ACTIVE_CLAIMS_COUNT > 0)
	BEGIN
		RAISERROR('Patient Has Existing Claim, Action Failed!!!', 16,1)
		SET @ATTENDANCE_ID = 0
		RETURN 
	END
*/

	INSERT INTO [Attendance]
			   (
				[Patient_ID]
			   ,[Patient_Branch_ID]
			   ,[Card_ID]
			   ,[Billing_Module_ID]
			   ,[OPD_IPD_ID]
			   ,[Tariff_Code_ID]
			   ,[Accreditor_ID]
			   ,[Diagnosis_ID]
			   ,[Charge_Principal]
			   ,[Attendance_Type_ID]
			   ,[Outcome_ID]
			   ,[Start_Dt]
			   ,[Start_Tm]
			   ,[End_Dt]
			   ,[Status_ID]
			   ,payment_mode_id
			   )
		SELECT
			[Patient_ID] = C.Patient_ID
		   ,[Patient_Branch_ID] = PT.Branch_ID
		   ,[Card_ID] = C.Card_ID
		   ,[Billing_Module_ID] = P.Billing_Module_ID
		   ,[OPD_IPD_ID] = @OPD_IPD_ID
		   ,[Tariff_Code_ID] =  (CASE @OPD_IPD_ID WHEN 1 THEN P.OPD_Tariff_Code_ID WHEN 2 THEN P.IPD_Tariff_Code_ID END)
		   ,[Accreditor_ID] = P.Accreditor_ID
		   ,[Diagnosis_ID] = 1
		   ,[Charge_Principal] = b.Charge_Principal
		   ,[Attendance_Type_ID] = @Attendance_Type_ID
		   ,[Outcome_ID] = 2
		   ,[Start_Dt] =  @START_DATE
		   ,[Start_Tm] = @START_TIME
		   ,[End_Dt]  =  DATEADD(DAY, B.Mature_Days, @START_DATE)
		   ,[Status_ID] = 2
		   ,Payment_Mode_ID = p.Payment_Mode_ID
		FROM Patient_Cards C,Patients PT, Payment_Modes P, Billing_Modules B
		WHERE C.Patient_ID = PT.Patient_ID
		AND C.Payment_Mode_ID = P.Payment_Mode_ID
		AND P.Billing_Module_ID = B.Billing_Module_ID
		AND C.Card_ID = @CARD_ID
		
		SET @ATTENDANCE_ID = SCOPE_IDENTITY()
			
		
		RETURN @ATTENDANCE_ID
END








GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_ATTENDANCE_DIAGNOSIS =====

CREATE PROC SP_REGISTER_ATTENDANCE_DIAGNOSIS
(@ATTENDANCE_ID BIGINT, @DIAGNOSIS_DT DATE, @DIAGNOSIS_ID INT)
AS
BEGIN
	DECLARE 
		 @TARIFF_CODE_ID	SMALLINT
		,@DATE				DATE
		,@StartTime			datetime

	select 
		 @TARIFF_CODE_ID	= TARIFF_CODE_ID 
		,@DATE				= Start_Dt
		,@StartTime			= dbo.fnCombineDateTime(@DIAGNOSIS_DT, getdate())
	FROM Attendance 
	WHERE Attendance_ID = @ATTENDANCE_ID

	INSERT Attendance_Diagnosis
	(DIAGNOSIS_DT, Attendance_ID,Diagnosis_ID, Amt)
	SELECT 
		 DIAGNOSIS_DT = @DIAGNOSIS_DT
		,Attendance_ID = @ATTENDANCE_ID
		,Diagnosis_ID = A.Diagnosis_ID
		,AMT			= A.AMT
	FROM DBO.FN_Diagnosis_List(@TARIFF_CODE_ID, @DATE) A
	WHERE A.Diagnosis_ID = @DIAGNOSIS_ID


	insert attendance_product_requests(
			 attendance_id
			,product_package_id
			,qty
			,dosage
			,request_date
			,Dose
			,Frequency
			,Days
			,EffectDate
			,EndingDate
			,branch_id)
	select
			 attendance_id			= @ATTENDANCE_ID
			,product_package_id		= d.ProductPackageID
			,qty					= d.Quantity
			,dosage					= d.Dosage
			,request_date			= @DIAGNOSIS_DT
			,Dose					= d.Strength
			,Frequency				= d.Frequency
			,Days					= d.Days
			,EffectDate				= @StartTime
			,EndingDate				= dateadd(day,d.Days,@StartTime)
			,branch_id				= 1
	from ait.DrugTable d
	where d.DiagnosisID = @DIAGNOSIS_ID
	and d.ProductPackageID not in (
		select distinct
			p.ProductPackageID
		from ait.DrugTable p, attendance_product_requests r
		where p.ProductPackageID = r.product_package_id
		and p.DiagnosisID = @DIAGNOSIS_ID
		and r.attendance_id = @ATTENDANCE_ID
	)

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_ATTENDANCE_SERVICE =====
CREATE PROC [dbo].[SP_REGISTER_ATTENDANCE_SERVICE]
(@ATTENDANCE_ID BIGINT, @SERVICE_DT DATE, @SERVICE_ID INT, @FRQ INT)
AS
BEGIN
	DECLARE @TARIFF_CODE_ID SMALLINT, @DATE DATE
	
	SELECT 
		 @TARIFF_CODE_ID = TARIFF_CODE_ID 
		,@DATE = Start_Dt
	FROM Attendance 
	WHERE Attendance_ID = @ATTENDANCE_ID
	
	INSERT INTO Attendance_Service
	(Attendance_ID,Service_Dt,Service_ID,FrQ,Unit_Amt)
	SELECT 
		 Attendance_ID = @ATTENDANCE_ID
		,Service_Dt = @SERVICE_DT
		,Service_ID = S.Service_ID
		,FrQ  = @FRQ
		,Unit_Amt = S.Amt
	FROM DBO.FN_Service_List(@TARIFF_CODE_ID, @DATE) S
	WHERE S.Service_ID = @SERVICE_ID
END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_ATTENDANCE_VISIT =====
CREATE PROC SP_REGISTER_ATTENDANCE_VISIT
(@ATTENDANCE_ID BIGINT, @VISIT_DATE DATE, @VISIT_TIME TIME)
AS
BEGIN
INSERT INTO Attendance_Visits(Attendance_ID, Visit_Dt, Visit_Tm)
VALUES(@ATTENDANCE_ID, @VISIT_DATE, @VISIT_TIME)
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_INVOICE =====

CREATE PROC [dbo].[SP_REGISTER_INVOICE]
(
 @INVOICE_NO	VARCHAR(50)
,@SUPPLIER_ID	INT
,@SUBMIT_DT		DATE
,@EXPECT_DT		DATE
,@TAX			DECIMAL(5,3)
,@REMARKS		VARCHAR(100)
,@INVOICE_ID	BIGINT OUTPUT
)
AS
BEGIN

	INSERT INTO INVOICE(Invoice_No, Supplier_ID, Submited_Dt,Expected_Dt,Tax_Percent, Remarks)
	VALUES (@INVOICE_NO,@SUPPLIER_ID,@SUBMIT_DT, @EXPECT_DT, @TAX, @REMARKS)

	SET @INVOICE_ID = SCOPE_IDENTITY()


END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_INVOICE_ITEM =====
CREATE PROC [dbo].[SP_REGISTER_INVOICE_ITEM]
(@INVOICE_ID BIGINT, @PRODUCT_PACKAGE_ID INT)
AS
BEGIN
DECLARE @PART_NO VARCHAR(25), @TRAN_LOG_ID BIGINT

SELECT 
 @PART_NO = '00000'
,@TRAN_LOG_ID =  Tran_Log_ID
FROM Invoice
WHERE Invoice_ID = @INVOICE_ID

INSERT INTO Invoice_Items
(Invoice_ID, Product_Package_ID, Part_No, Qty, Unit_Amt,Tran_Log_ID)
VALUES(@INVOICE_ID, @PRODUCT_PACKAGE_ID, @PART_NO,1,0.01,@TRAN_LOG_ID)

END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_INWARD_TRANSFER =====


CREATE PROC [dbo].[SP_REGISTER_INWARD_TRANSFER]
(@TRANSFER_ID BIGINT, @ERROR_ID INT OUTPUT)
AS
BEGIN 
	DECLARE  @Tran_Log_ID BIGINT, @Dest_Tran_Log_ID BIGINT
	,@Detail_Log_ID BIGINT, @Dest_Detail_Log_ID BIGINT, @QTY INT
	,@ID BIGINT, @ERROR_MESSAGE VARCHAR(300)

	SET @ERROR_ID = 0 
	
	BEGIN TRAN T1


	SELECT 
		 @Tran_Log_ID = Tran_Log_ID
		,@Dest_Tran_Log_ID = Dest_Tran_Log_ID 
		,@QTY = Qty
	FROM Item_Transfer 
	WHERE Transfer_ID = @TRANSFER_ID
	
	IF (@QTY = 0)
	BEGIN
		SET @ERROR_ID = 1
		RAISERROR('Transfer has No Items, Action Failed !!',16,1)
		ROLLBACK TRAN T1
		RETURN
	END
	
	DECLARE CSR CURSOR FOR 
						SELECT 
							Detail_Log_ID 
						FROM Item_Tran_Details 
						WHERE Tran_Log_ID = @Tran_Log_ID 
						ORDER BY ID
						
	OPEN CSR
	
	FETCH NEXT FROM CSR INTO @Detail_Log_ID
	
	WHILE @@FETCH_STATUS = 0
	BEGIN
			INSERT INTO Item_Tran_Details(Tran_Log_ID,Invoice_Item_ID,Qty, WareHouse_ID)
			SELECT @Dest_Tran_Log_ID, Invoice_Item_ID, Qty,DBO.My_WareHouse_ID()
			 FROM Item_Tran_Details 
			 WHERE Detail_Log_ID = @Detail_Log_ID
			 
			IF (@@ERROR <> 0)
			BEGIN
				SELECT @ERROR_MESSAGE = ERROR_MESSAGE(), @ERROR_ID = @@ERROR
				RAISERROR(@ERROR_MESSAGE,16,1)
				ROLLBACK TRAN T1
				RETURN
			END	
			
			 SET @ID = SCOPE_IDENTITY()
			 
			 SELECT 
				@Dest_Detail_Log_ID = Detail_Log_ID 
			 FROM Item_Tran_Details WHERE ID = @ID
			 
			 INSERT INTO Detail_Log_Map(Detail_Log_ID, Map_Detail_Log_ID) 
			 VALUES(@Detail_Log_ID, @Dest_Detail_Log_ID)
			
				IF (@@ERROR <> 0)
				BEGIN
					SELECT @ERROR_MESSAGE = ERROR_MESSAGE(), @ERROR_ID = @@ERROR
					RAISERROR(@ERROR_MESSAGE,16,1)
					ROLLBACK TRAN T1
					RETURN
				END	
			
			 FETCH NEXT FROM CSR INTO @Detail_Log_ID
	 
	END
	
			IF (@@ERROR <> 0)
			BEGIN
				SELECT @ERROR_MESSAGE = ERROR_MESSAGE(), @ERROR_ID = @@ERROR
				RAISERROR(@ERROR_MESSAGE,16,1)
				ROLLBACK TRAN T1
				RETURN
			END	
			
	COMMIT TRAN T1
	

	CLOSE CSR
	DEALLOCATE CSR
	
END 


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_ITEM_TRAN_DETAILS =====
CREATE PROC SP_REGISTER_ITEM_TRAN_DETAILS
(@TRAN_LOG_ID BIGINT, @INVOICE_ITEM_ID BIGINT)
AS
BEGIN
	DECLARE @DETAIL_TABLE_ID TINYINT
	SELECT 
		@DETAIL_TABLE_ID = Log_Detail_Table_ID 
	FROM Item_Tran_Log
	WHERE Tran_Log_ID = @TRAN_LOG_ID

	IF(@DETAIL_TABLE_ID = 1)
	BEGIN
		INSERT INTO Item_Tran_Details(Tran_Log_ID,Invoice_Item_ID)
		VALUES (@TRAN_LOG_ID, @INVOICE_ITEM_ID)
	END

	IF(@DETAIL_TABLE_ID = 2)
	BEGIN
		INSERT INTO Item_Tran_Details_2(Tran_Log_ID,Invoice_Item_ID)
		VALUES (@TRAN_LOG_ID, @INVOICE_ITEM_ID)
	END
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_ITEM_TRAN_DETAILS_2 =====
CREATE proc SP_REGISTER_ITEM_TRAN_DETAILS_2
(@tran_log_id bigint, @invoice_item_id bigint, @issue_dt date)
as
begin
	declare 
		 @detail_table_id		tinyint
		,@rate					decimal(20,6)
		,@product_package_id	int
		,@effect_dt				date
		,@billing_module_id		smallint
	
	select 
		@product_package_id = product_package_id
	from invoice_items
	where invoice_item_id = @invoice_item_id
	
	select 
		 @detail_table_id	= log_detail_table_id 
		--,@rate			= dbo.product_cost_by_date(@product_package_id, tariff_code_id,convert(date, create_dt))
		,@effect_dt			= convert(date, create_dt)
		,@billing_module_id = t.drug_billing_module_id
	from item_tran_log l, Tariff_Codes t
	where l.tariff_code_id = t.tariff_code_id
	and l.tran_log_id = @tran_log_id

	if(@detail_table_id = 1)
	begin
	
		insert into item_tran_details(tran_log_id,invoice_item_id)
		values (@tran_log_id, @invoice_item_id)

		return 0
	end


	if(@detail_table_id = 2)
	begin
		set @rate = dbo.fn_branch_product_tariff(default, @billing_module_id, @product_package_id, @effect_dt)

		insert into item_tran_details_2(tran_log_id, invoice_item_id, unit_amt, issue_dt)
		values (@tran_log_id, @invoice_item_id,@rate, @issue_dt)
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_ITEM_TRANSFER =====
CREATE PROC [dbo].[SP_REGISTER_ITEM_TRANSFER]
( @DESTINATION_WAREHOUSE_ID INT
 ,@TRANSRE_DT DATETIME
 ,@REMARKS VARCHAR(200)
 ,@TRANSFR_ID BIGINT OUTPUT
 ,@TRAN_LOG_ID BIGINT OUTPUT
)
AS
BEGIN
	INSERT INTO ITEM_TRANSFER(Dest_WareHouse_ID,Trasfer_Dt,Remarks) 
	VALUES(@DESTINATION_WAREHOUSE_ID, @TRANSRE_DT, @REMARKS)
	
	SET @TRANSFR_ID = SCOPE_IDENTITY()
	
	SELECT 
		@TRAN_LOG_ID = Tran_Log_ID 
	FROM Item_Transfer 
	WHERE Transfer_ID = @TRANSFR_ID
	
	RETURN
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_MISC_TRAN =====
CREATE PROC SP_REGISTER_MISC_TRAN
(@INVOICE_ITEM_ID BIGINT, @QTY INT, @Tran_Type_ID INT, @Remarks VARCHAR(100), @ERROR_ID INT OUTPUT)
AS
BEGIN
DECLARE @TRAN_LOG_ID BIGINT, @ERROR_MESSAGE VARCHAR(300)

BEGIN TRAN MT
	INSERT INTO Item_Tran_Log(Tran_Type_ID, Origin_ID, Tax, Remarks)
					VALUES(@Tran_Type_ID,@INVOICE_ITEM_ID ,0 ,@Remarks)
					
	SELECT @TRAN_LOG_ID = SCOPE_IDENTITY(), @ERROR_ID = @@ERROR, @ERROR_MESSAGE = ERROR_MESSAGE()
	
	IF (@ERROR_ID !=0)
	BEGIN
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN MT
		RETURN
	END
	
	INSERT INTO Item_Tran_Details(Tran_Log_ID,Invoice_Item_ID,Qty)
		VALUES(@TRAN_LOG_ID, @INVOICE_ITEM_ID, @QTY)
		
	SELECT @ERROR_ID = @@ERROR, @ERROR_MESSAGE = ERROR_MESSAGE()
	
	IF (@ERROR_ID !=0)
	BEGIN
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN MT
		RETURN
	END
	
	UPDATE Item_Tran_Log
	SET Status_ID = 1
	WHERE Tran_Log_ID = @TRAN_LOG_ID

	SELECT @ERROR_ID = @@ERROR, @ERROR_MESSAGE = ERROR_MESSAGE()
	
	IF (@ERROR_ID !=0)
	BEGIN
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN MT
		RETURN
	END
	
COMMIT TRAN MT

END
					
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_PACKAGE_CONVERSION =====
CREATE PROC SP_REGISTER_PACKAGE_CONVERSION
(@Invoice_Item_ID BIGINT, @QTY INT, @Dest_Product_Package_ID INT, @Dest_Unit_Cost DECIMAL(10,2))
AS
BEGIN
	DECLARE 
		 @ID					BIGINT
		,@ERROR_ID				INT
		,@ERROR_MESSAGE			VARCHAR(300)
		
BEGIN TRAN TT

	INSERT INTO Item_Tran_Details_3(Invoice_Item_ID, Qty, Dest_Product_Package_ID, Dest_Unit_Amt)
	VALUES(@Invoice_Item_ID, @QTY, @Dest_Product_Package_ID, @Dest_Unit_Cost)
	
	SET @ID = SCOPE_IDENTITY()
	
	SELECT @ERROR_ID = @@ERROR, @ERROR_MESSAGE = ERROR_MESSAGE()				

	IF (@@ERROR != 0)
	BEGIN
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN TT
		RETURN
	END	
	
	EXEC SP_REGISTER_PACKAGE_CONVERSION_INVOICE_ITEM @ID, @ERROR_ID OUTPUT, @ERROR_MESSAGE OUTPUT

	IF (@@ERROR != 0)
	BEGIN
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN TT
		RETURN
	END	
	
COMMIT TRAN TT

END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_PACKAGE_CONVERSION_INVOICE_ITEM =====


CREATE PROC [dbo].[SP_REGISTER_PACKAGE_CONVERSION_INVOICE_ITEM]
(@ID BIGINT	, @ERROR_ID INT OUTPUT, @ERROR_MESSAGE VARCHAR(300) OUTPUT)
AS
BEGIN
DECLARE 
	 @NEW_INVOICE_ITEM_ID	BIGINT
	,@DEST_TRAN_LOG_ID		BIGINT
	,@DEST_DETAIL_LOG_ID	BIGINT
	,@TRAN_LOG_ID			BIGINT
	,@ALLOW_UPDATE			BIT
	
BEGIN TRAN T1

	SELECT 
		@ALLOW_UPDATE = L.Allow_Update
	FROM Item_Tran_Details_3 D, Item_Tran_Log L, Tran_Status S
	WHERE D.Tran_Log_ID = L.Tran_Log_ID
	AND L.Status_ID = S.Status_ID
	AND D.ID = @ID

	IF (@ALLOW_UPDATE = 0)
	BEGIN
		SELECT @ERROR_MESSAGE = 'Cannot update @ this Status', @ERROR_ID = -1
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN T1
		RETURN
	END
	
	
	INSERT INTO Item_Tran_Log(Tran_Type_ID, Origin_ID, Tax, Remarks)
					SELECT 
						 7
						,I.ID
						,0
						,CONVERT(VARCHAR(100),'Converted From ' + P.Description)
					FROM Item_Tran_Details_3 I, Invoice_Items V, Product_Packages PP, Packages P
					WHERE I.Invoice_Item_ID = V.Invoice_Item_ID
					AND V.Product_Package_ID = PP.Product_Package_ID
					AND PP.Package_ID = P.Package_ID
					AND I.ID = @ID
	
	SELECT @DEST_TRAN_LOG_ID = SCOPE_IDENTITY()

	
	SELECT 
		 @ERROR_ID = @@ERROR
		,@ERROR_MESSAGE = ERROR_MESSAGE()				

	IF (@@ERROR != 0)
	BEGIN
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN T1
		RETURN
	END	
		
		
	INSERT INTO Invoice_Items
	(Invoice_ID, Product_Package_ID, Part_No, Barcode,Discount, Qty, Unit_Amt, Is_Invoice_Item, Tran_Log_ID)
	SELECT
		Invoice_ID = V.Invoice_ID
		,Product_Package_ID = I.Dest_Product_Package_ID
		,Part_No = V.Part_No
		,Barcode = V.Barcode
		,Discount = V.Discount
		,Qty = I.Dest_Qty
		,Unit_Amt = I.Dest_Unit_Amt
		,Is_Invoice_Item = 0
		,Tran_Log_ID = @DEST_TRAN_LOG_ID
	FROM Item_Tran_Details_3 I, Invoice_Items V
	WHERE I.Invoice_Item_ID = V.Invoice_Item_ID
	AND I.ID = @ID
	
	SELECT 
		 @NEW_INVOICE_ITEM_ID = SCOPE_IDENTITY()
		,@ERROR_ID = @@ERROR
		,@ERROR_MESSAGE = ERROR_MESSAGE()				

	IF (@@ERROR != 0)
	BEGIN
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN T1
		RETURN
	END	
	
	SELECT 
		@DEST_DETAIL_LOG_ID = I.Detail_Log_ID
	FROM Invoice_Items I, Invoice V
	WHERE I.Invoice_ID = V.Invoice_ID
	AND I.Invoice_Item_ID = @NEW_INVOICE_ITEM_ID

	SELECT @ERROR_ID = @@ERROR, @ERROR_MESSAGE = ERROR_MESSAGE()				

	IF (@@ERROR != 0)
	BEGIN
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN T1
		RETURN
	END	
			
	UPDATE Item_Tran_Details_3
	SET Dest_Detail_Log_ID = @DEST_DETAIL_LOG_ID
	,Dest_Tran_Log_ID = @DEST_TRAN_LOG_ID
	,Dest_Invoice_Item_ID = @NEW_INVOICE_ITEM_ID
	WHERE ID = @ID

	SELECT @ERROR_ID = @@ERROR, @ERROR_MESSAGE = ERROR_MESSAGE()				

	IF (@@ERROR != 0)
	BEGIN
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN T1
		RETURN
	END	
		
	SELECT 
		@TRAN_LOG_ID = Tran_Log_ID 
	FROM Item_Tran_Details_3 
	WHERE ID = @ID
	
	SELECT @ERROR_ID = @@ERROR, @ERROR_MESSAGE = ERROR_MESSAGE()				

	IF (@@ERROR != 0)
	BEGIN
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN T1
		RETURN
	END
	
	UPDATE Item_Tran_Log SET Status_ID = 1 
	WHERE Tran_Log_ID = @TRAN_LOG_ID
	
	UPDATE Item_Detail_Log SET Tran_Log_ID = @DEST_TRAN_LOG_ID
	WHERE Detail_Log_ID = @DEST_DETAIL_LOG_ID
	
	SELECT @ERROR_ID = @@ERROR, @ERROR_MESSAGE = ERROR_MESSAGE()				

	IF (@@ERROR != 0)
	BEGIN
		RAISERROR(@ERROR_MESSAGE,16,1)
		ROLLBACK TRAN T1
		RETURN
	END

	COMMIT TRAN T1
END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_PATIENT_FINGER =====

CREATE PROC SP_REGISTER_PATIENT_FINGER
(@PATIENT_ID BIGINT, @FINGER_ID SMALLINT, @PHOTO IMAGE, @TEMPLATE IMAGE)
AS
BEGIN

	DELETE FROM Patient_Fingers
	WHERE Patient_ID = @PATIENT_ID
	AND Finger_ID = @FINGER_ID
	
		INSERT INTO Patient_Fingers(Patient_ID,Finger_ID, Photo, Template)
							VALUES (@PATIENT_ID, @FINGER_ID, @PHOTO, @TEMPLATE)
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_register_patient_payment =====

create proc sp_register_patient_payment
(
	 @payment_dt		date
	,@payment_tm		time
	,@patient_id		bigint
	,@journal_id		int
	,@amt				decimal(20,2)
	,@add_description	bit
	,@description		varchar(200)
	,@attendance_id		bigint			= null
	,@cheque_no			varchar(20)		= null
	,@receipt_id		bigint					output
	,@error_id			int				= 0		output
	,@error_msg			sysname			= null	output
)
as
begin

	declare @count int

	if ((@add_description = 1) and (len(rtrim(ltrim(@description))) = 0))
	begin
			select 
				 @receipt_id = 0
				,@error_id	= -1
				,@error_msg = 'Add Description of payment if that option is Checked'
				
		return -1
	end


	if (@attendance_id > 0)
	begin
		select 
			@count = COUNT(1)
		from Attendance
		where Attendance_ID = @attendance_id
		and Patient_ID = @patient_id

		if (@count = 0)
		begin
				select 
					 @receipt_id = 0
					,@error_id	= -2
					,@error_msg = 'Attendance # is not for Patient'
					
			return -2
		end
	end

	if(@attendance_id = 0)
	begin
		set @attendance_id = null
	end
	
	begin try
		insert into patient_pmt_history
				   ([payment_dt]
				   ,[payment_tm]
				   ,[patient_id]
				   ,[journal_id]
				   ,[amt]
				   ,[add_description]
				   ,[description]
				   ,[attendance_id]
				   ,[cheque_no])
			 values
					(
					 @payment_dt
					,@payment_tm
					,@patient_id
					,@journal_id
					,@amt
					,@add_description
					,@description
					,@attendance_id
					,@cheque_no
					)
					
			select 
				 @receipt_id = scope_identity()
				,@error_id	= 0
				,@error_msg = null
				
			return 0
	end try

	begin catch
			select 
				 @receipt_id	= 0
				,@error_id		= ERROR_NUMBER()
				,@error_msg		= ERROR_MESSAGE()
				
			return -1
			
	end catch
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_ROLE_MEMBER =====
CREATE PROC SP_REGISTER_ROLE_MEMBER
(@ROLE_NAME SYSNAME, @MEMBER_NAME SYSNAME)
AS
EXEC SP_ADDROLEMEMBER @ROLE_NAME, @MEMBER_NAME
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_USER_LOGIN =====
CREATE PROC [dbo].[SP_REGISTER_USER_LOGIN]
(@USER_NAME SYSNAME, @PASS_WD SYSNAME)
AS
BEGIN

	DECLARE @SQL NVARCHAR(300)
		 ,@BRANCH_ID INT = DBO.MY_BRANCH_ID()
		 ,@WAREHOUSE_ID INT = DBO.MY_WAREHOUSE_ID()

	SELECT @SQL = 'CREATE LOGIN [' + @USER_NAME + '] with Password =' + '''' + @PASS_WD + '''' + ', CHECK_POLICY = OFF'
	
	EXECUTE (@SQL)
	
	
	--SELECT @SQL = 'exec master..sp_addsrvrolemember @loginame = N'+ ''''+ @user_name + '''' + ', @rolename = N''sysadmin'''
	exec sp_add_sysadmin @USER_NAME


	SELECT @SQL = 'CREATE USER [' + @USER_NAME + '] FOR LOGIN [' + @USER_NAME + ']'
	
	EXECUTE (@SQL)
	
	EXECUTE SP_UPDATE_USER_DEFAULT @USER_NAME, @BRANCH_ID, @WAREHOUSE_ID

END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_USER_MENU =====

CREATE PROC SP_REGISTER_USER_MENU
(@USER_NAME SYSNAME, @MENU_ID SMALLINT)
AS
BEGIN

INSERT INTO [App_Menu_Users]
           ([Menu_ID]
           ,[Name])
     VALUES(@MENU_ID, @USER_NAME)

END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_VITAL_EPISODE =====
CREATE PROC SP_REGISTER_VITAL_EPISODE
(@ATTENDANCE_ID BIGINT, @EPISODE_DATE DATE, @EPISODE_TIME TIME, @EPISODE_ID BIGINT OUTPUT)
AS
BEGIN
	INSERT INTO Attendance_Vital_Episode
	(Attendance_ID,Episode_Dt,Episode_Tm) VALUES (@ATTENDANCE_ID,@EPISODE_DATE,@EPISODE_TIME)
	
	SET @EPISODE_ID = SCOPE_IDENTITY()
END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_REGISTER_VITAL_EPISODE_DETAIL =====

CREATE PROC SP_REGISTER_VITAL_EPISODE_DETAIL
(@EPISODE_ID BIGINT, @VITAL_ID TINYINT, @VALUE_1 FLOAT, @VALUE_2 FLOAT = 0)
AS
BEGIN
INSERT INTO Attendance_Vital_Details
(Episode_ID,Vital_ID,Value_1,Value_2)
VALUES (@EPISODE_ID, @VITAL_ID, @VALUE_1, @VALUE_2)
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_renamediagram =====

	CREATE PROCEDURE dbo.sp_renamediagram
	(
		@diagramname 		sysname,
		@owner_id		int	= null,
		@new_diagramname	sysname
	
	)
	WITH EXECUTE AS 'dbo'
	AS
	BEGIN
		set nocount on
		declare @theId 			int
		declare @IsDbo 			int
		
		declare @UIDFound 		int
		declare @DiagId			int
		declare @DiagIdTarg		int
		declare @u_name			sysname
		if((@diagramname is null) or (@new_diagramname is null))
		begin
			RAISERROR ('Invalid value', 16, 1);
			return -1
		end
	
		EXECUTE AS CALLER;
		select @theId = DATABASE_PRINCIPAL_ID();
		select @IsDbo = IS_MEMBER(N'db_owner'); 
		if(@owner_id is null)
			select @owner_id = @theId;
		REVERT;
	
		select @u_name = USER_NAME(@owner_id)
	
		select @DiagId = diagram_id, @UIDFound = principal_id from dbo.sysdiagrams where principal_id = @owner_id and name = @diagramname 
		if(@DiagId IS NULL or (@IsDbo = 0 and @UIDFound <> @theId))
		begin
			RAISERROR ('Diagram does not exist or you do not have permission.', 16, 1)
			return -3
		end
	
		-- if((@u_name is not null) and (@new_diagramname = @diagramname))	-- nothing will change
		--	return 0;
	
		if(@u_name is null)
			select @DiagIdTarg = diagram_id from dbo.sysdiagrams where principal_id = @theId and name = @new_diagramname
		else
			select @DiagIdTarg = diagram_id from dbo.sysdiagrams where principal_id = @owner_id and name = @new_diagramname
	
		if((@DiagIdTarg is not null) and  @DiagId <> @DiagIdTarg)
		begin
			RAISERROR ('The name is already used.', 16, 1);
			return -2
		end		
	
		if(@u_name is null)
			update dbo.sysdiagrams set [name] = @new_diagramname, principal_id = @theId where diagram_id = @DiagId
		else
			update dbo.sysdiagrams set [name] = @new_diagramname where diagram_id = @DiagId
		return 0
	END
	
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendance =====
CREATE proc sp_report_attendance
(
	 @begin_date	date
	,@end_date		date
)
as
begin

	select
		 t.Description
		,t.Cash
		,t.NHIS
		,t.NGO
		,t.Creditors
		,t.CashSales
		,t.Totals
	from
	(
	select
		 Description = dbo.format$(a.Start_Dt,'dd/MMM/yyyy')
		,Date = a.Start_Dt
		,Cash = dbo.format#(sum((case when a.Billing_Module_ID = 1 then 1 else 0 end)),'#')
		,NHIS = dbo.format#(sum((case when a.Billing_Module_ID = 2 then 1 else 0 end)),'#')
		,NGO = dbo.format#(sum((case when a.Billing_Module_ID = 3 then 1 else 0 end)),'#')
		,Creditors = dbo.format#(sum((case when a.Billing_Module_ID = 4 then 1 else 0 end)),'#')
		,CashSales = dbo.format#(sum((case when a.Billing_Module_ID = 5 then 1 else 0 end)),'#')
		,Totals = dbo.format#(sum(1),'#')
	from attendance a
	where a.Start_Dt between @begin_date and @end_date
	group by dbo.format$(a.Start_Dt,'dd/MMM/yyyy'),a.Start_Dt

	union all

	select
		 Description = 'Total Attendance'
		,Date = convert(date,@end_date)
		,Cash = dbo.format#(sum((case when a.Billing_Module_ID = 1 then 1 else 0 end)),'#')
		,NHIS = dbo.format#(sum((case when a.Billing_Module_ID = 2 then 1 else 0 end)),'#')
		,NGO = dbo.format#(sum((case when a.Billing_Module_ID = 3 then 1 else 0 end)),'#')
		,Creditors = dbo.format#(sum((case when a.Billing_Module_ID = 4 then 1 else 0 end)),'#')
		,CashSales = dbo.format#(sum((case when a.Billing_Module_ID = 5 then 1 else 0 end)),'#')
		,Totals = dbo.format#(sum(1),'#')
	from attendance a
	where a.Start_Dt between @begin_date and @end_date
	) t
	order by t.Date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_Absconded =====

CREATE proc [dbo].[sp_report_attendances_by_Absconded]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,AbscondDate	= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
		,level			= 0     
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Outcome_ID = 6	
	and a.Start_Dt between @begin_date and @end_date
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,AbscondDate	= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
		,level			= 1   
	from attendance
	where Start_Dt between @begin_date and @end_date
	and Outcome_ID = 6
	order by level, Name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_Admitted =====
CREATE proc [dbo].[sp_report_attendances_by_Admitted]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,Discharged		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
		,lvl			= 0
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Start_Dt between @begin_date and @end_date
	and a.OPD_IPD_ID = 2
	and a.Outcome_ID = 2	
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,Discharged		= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
		,lvl			= 1
	from attendance
	where Start_Dt between @begin_date and @end_date
	and OPD_IPD_ID = 2
	and Outcome_ID = 2
	order by lvl,Name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_CashnCarry =====
CREATE proc [dbo].[sp_report_attendances_by_CashnCarry]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,EndDate		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
		,lvl			= 0  
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Start_Dt between @begin_date and @end_date
	and b.Billing_Module_ID = 1
	and a.OPD_IPD_ID	= 1
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,EndDate		= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
		,lvl			= 1
	from attendance
	where Start_Dt between @begin_date and @end_date
	and Billing_Module_ID = 1
	and OPD_IPD_ID = 1
	order by lvl,Name
end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_CashnCarry_IPD =====
CREATE proc [dbo].[sp_report_attendances_by_CashnCarry_IPD]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
		select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,EndDate		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
		,lvl			= 0  
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Start_Dt between @begin_date and @end_date
	and b.Billing_Module_ID = 1
	and a.OPD_IPD_ID	= 2
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,EndDate		= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
		,lvl			= 1
	from attendance
	where Start_Dt between @begin_date and @end_date
	and Billing_Module_ID = 1
	and OPD_IPD_ID = 2
	order by lvl,Name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_company =====

create proc  sp_report_attendances_by_company
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,EndDate		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and b.Billing_Module_ID = 4
	and a.Start_Dt between @begin_date and @end_date
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,EndDate		= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
	from attendance
	where Start_Dt between @begin_date and @end_date
	and Billing_Module_ID = 4
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_dead =====


CREATE proc [dbo].[sp_report_attendances_by_dead]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,DeadDate		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
		,lvl			= 0
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Outcome_ID = 5	
	and a.Start_Dt between @begin_date and @end_date
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,DeadDate		= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
		,lvl			= 1
	from attendance
	where Start_Dt between @begin_date and @end_date
	and Outcome_ID = 5
	order by lvl, Name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_Detained =====
CREATE proc [dbo].[sp_report_attendances_by_Detained]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,TransFerDate	= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
		,lvl			= 0
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Start_Dt between @begin_date and @end_date
	and Attendance_ID in (select attendance_id from outcome_log where outcome_id = 3)
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,TransFerDate	= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
		,lvl			= 1
	from attendance
	where Start_Dt between @begin_date and @end_date
	and Attendance_ID in (select attendance_id from outcome_log where outcome_id = 3)
	order by lvl, Name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_Discharged =====

CREATE proc [dbo].[sp_report_attendances_by_Discharged]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,Discharged		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
		,lvl			= 0
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Start_Dt between @begin_date and @end_date
	and a.OPD_IPD_ID = 2
	and a.Outcome_ID = 1	
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,Discharged		= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
		,lvl			= 1
	from attendance
	where Start_Dt between @begin_date and @end_date
	and OPD_IPD_ID = 2
	and Outcome_ID = 1
	order by lvl,Name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_mode =====
CREATE proc [dbo].[sp_report_attendances_by_mode]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,EndDate		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and i.OPD_IPD_ID		= 1
	and a.Start_Dt between @begin_date and @end_date
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,EndDate		= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
	from attendance
	where Start_Dt between @begin_date and @end_date
	and OPD_IPD_ID = 1	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_mode_IPD =====
create proc sp_report_attendances_by_mode_IPD
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,EndDate		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and i.OPD_IPD_ID		= 2
	and a.Start_Dt between @begin_date and @end_date
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,EndDate		= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
	from attendance
	where Start_Dt between @begin_date and @end_date
	and OPD_IPD_ID = 2	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_NGO =====
CREATE proc [dbo].[sp_report_attendances_by_NGO]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,EndDate		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and b.Billing_Module_ID = 3
	and a.Start_Dt between @begin_date and @end_date
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,EndDate		= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
	from attendance
	where Start_Dt between @begin_date and @end_date
	and Billing_Module_ID = 3
end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_NHIS =====
CREATE proc [dbo].[sp_report_attendances_by_NHIS]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,EndDate		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,NHISno			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,[Services]		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,CreatedBy		= a.create_by
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Start_Dt between @begin_date and @end_date
	and b.Billing_Module_ID = 2
	and a.OPD_IPD_ID = 1
	union all
		select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,EndDate		= ''
		,[OPD/IPD]		= ''
		,NHISno			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,[Services]		= ''
		,Total			= ''
		,Status			= ''
		,CreatedBy		= ''
		from attendance
	where Start_Dt between @begin_date and @end_date
	and Billing_Module_ID = 2
	and OPD_IPD_ID = 1
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_NHIS_IPD =====

create proc sp_report_attendances_by_NHIS_IPD
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,EndDate		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,NHISno			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,[Services]		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,CreatedBy		= a.create_by
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Start_Dt between @begin_date and @end_date
	and b.Billing_Module_ID = 2
	and a.OPD_IPD_ID = 2
	union all
		select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,EndDate		= ''
		,[OPD/IPD]		= ''
		,NHISno			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,[Services]		= ''
		,Total			= ''
		,Status			= ''
		,CreatedBy		= ''
		from attendance
	where Start_Dt between @begin_date and @end_date
	and Billing_Module_ID = 2
	and OPD_IPD_ID = 2
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_attendances_by_TransferedOut =====
CREATE proc [dbo].[sp_report_attendances_by_TransferedOut]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
		 ClaimNo		= a.attendance_id
		,BeginDate		= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,BeginTime		= dbo.format$(a.start_tm,'hh:mm tt')
		,TransFerDate	= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,[OPD/IPD]		= i.code
		,CardNo			= c.card_no
		,FolderNo		= p.folder_no
		,Name			= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,Gender			= p.gender_id
		,Age			= datediff(year,p.birth_dt,a.start_dt)
		,PhoneNo		= p.mobile_no
		,Mode			= b.name
		,PatientBal		= dbo.format#(p.balance,'#.##')
		,PatientBill	= dbo.format#(a.amt_patient,'#.##')
		,AccreditorBill	= dbo.format#(a.amt_accreditor,'#.##')
		,Drugs			= dbo.format#(a.amt_prod_total,'#.##')
		,Services		= dbo.format#(a.amt_service,'#.##')
		,Total			= dbo.format#(a.amt_total,'#.##')
		,Status			= s.description
		,Accreditor		= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,CreatedBy		= a.create_by
		,CreatedOn		= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Outcome_ID = 4	
	and a.End_Dt between @begin_date and @end_date
	union all
	select 
		 ClaimNo		= null
		,BeginDate		= 'Total'
		,BeginTime		= DBO.format#(count(1),'#')
		,TransFerDate	= ''
		,[OPD/IPD]		= ''
		,CardNo			= ''
		,FolderNo		= ''
		,Name			= ''
		,Gender			= ''
		,Age			= ''
		,PhoneNo		= ''
		,Mode			= ''
		,PatientBal		= ''
		,PatientBill	= ''
		,AccreditorBill	= ''
		,Drugs			= ''
		,Services		= ''
		,Total			= ''
		,Status			= ''
		,Accreditor		= ''
		,CreatedBy		= ''
		,CreatedOn		= ''
	from attendance
	where End_Dt between @begin_date and @end_date
	and Outcome_ID = 4
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_BPChecked =====
create proc sp_report_BPChecked
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	declare @visits table(PatientID bigint primary key, Visits int not null)
	
	insert @visits(PatientID,Visits)
	select
		 Patient_ID
		,Vol = count(1) 
	from attendance where Start_Dt <= @end_date
	group by Patient_ID
 
		
	select
		 No		 = row_number() over (order by a.attendance_id)
		,Date	 = dbo.FnFormat$(a.Start_Dt,'dd-MMM-yy')
		,Attend# = a.Attendance_ID
		,Folder# = p.Folder_No
		,Name	  = p.First_Name + ' ' + p.Last_Name
		,Gender	  = p.Gender_ID
		,Age	  = p.Age
		,BP		  = convert(varchar(8),dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 7)) + ' / ' +
					convert(varchar(8),dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 8))
		,ClientType = case when v.Visits = 1 then 'New Client' else 'Old Client' end
		,Visits = v.Visits
		,Mobile#  = p.Mobile_No
		--,Systolic		  = dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 7)
		--,Diastolic		  = dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 8)
	from attendance a	, Patients p, @visits v
	where a.Patient_ID = p.Patient_ID
	and p.Patient_ID = v.PatientID
	and Start_Dt between @begin_date and @end_date
	and a.Attendance_ID in 
	(
		select
			 d.attendance_id
		from attendance_vital_signs s, attendance_vital_dates d
		where s.date_id = d.date_id
		and s.vital_id in (7,8)
		and convert(date,d.value_date) between @begin_date and @end_date
	)
	and p.Age > 17
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_BPDiagnosed =====

create proc sp_report_BPDiagnosed
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	declare @visits table(PatientID bigint primary key, Visits int not null)
	
	insert @visits(PatientID,Visits)
	select
		 Patient_ID
		,Vol = count(1) 
	from attendance where Start_Dt <= @end_date
	group by Patient_ID
	
	select
		 No		 = row_number() over (order by a.attendance_id)
		,Date	 = dbo.FnFormat$(a.Start_Dt,'dd-MMM-yy')
		,Attend# = a.Attendance_ID
		,Folder# = p.Folder_No
		,Name	  = p.First_Name + ' ' + p.Last_Name
		,Gender	  = p.Gender_ID
		,Age	  = p.Age
		,BP		  = convert(varchar(8),dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 7)) + ' / ' +
					convert(varchar(8),dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 8))
		,ClientType = case when v.Visits = 1 then 'New Client' else 'Old Client' end
		,Visits = v.Visits
		,Mobile#  = p.Mobile_No
		--,Systolic		  = dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 7)
		--,Diastolic		  = dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 8)
	from attendance a	, Patients p, @visits v
	where a.Patient_ID = p.Patient_ID
	and p.Patient_ID = v.PatientID
	and Start_Dt between @begin_date and @end_date
	and a.Attendance_ID in 
	(
		select
			 d.attendance_id
		from attendance_vital_signs s, attendance_vital_dates d
		where s.date_id = d.date_id
		and s.vital_id in (7,8)
		and convert(date,d.value_date) between @begin_date and @end_date
	)
	and p.Age > 17
	and a.Attendance_ID in
	(
		select 
			a.Attendance_ID
		from attendance_diagnosis a, Diagnosis_List d
		where a.Diagnosis_ID = d.Diagnosis_ID
		and d.Name like '%hyper%'
	)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_BPHIGH =====

create proc sp_report_BPHIGH
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	declare @visits table(PatientID bigint primary key, Visits int not null)
	
	insert @visits(PatientID,Visits)
	select
		 Patient_ID
		,Vol = count(1) 
	from attendance where Start_Dt <= @end_date
	group by Patient_ID
	
	select
		 No		 = row_number() over (order by a.attendance_id)
		,Date	 = dbo.FnFormat$(a.Start_Dt,'dd-MMM-yy')
		,Attend# = a.Attendance_ID
		,Folder# = p.Folder_No
		,Name	  = p.First_Name + ' ' + p.Last_Name
		,Gender	  = p.Gender_ID
		,Age	  = p.Age
		,BP		  = convert(varchar(8),dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 7)) + ' / ' +
					convert(varchar(8),dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 8))
		,ClientType = case when v.Visits = 1 then 'New Client' else 'Old Client' end
		,Visits = v.Visits
		,Mobile#  = p.Mobile_No
	from attendance a	, Patients p, @visits v
	where a.Patient_ID = p.Patient_ID
	and p.Patient_ID = v.PatientID
	and Start_Dt between @begin_date and @end_date
	and a.Attendance_ID in 
	(
		select
			 d.attendance_id
		from attendance_vital_signs s, attendance_vital_dates d
		where s.date_id = d.date_id
		and s.vital_id in (7,8)
		and convert(date,d.value_date) between @begin_date and @end_date
	)
	and p.Age > 17
	and (dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 7) > 140
	or dbo.fn_attendance_vital_sign_last_value(a.attendance_ID, 8) > 90)
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_commandtexts =====

create proc sp_report_commandtexts
as
begin
	select distinct
		commandtext
	from reports
	where commandtext is not null

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_ConsultingRoomRegister =====
CREATE proc sp_report_ConsultingRoomRegister
(@begin_date date
,@end_date date)
as
begin

	declare @Attendance table
	(
		 Date		 sysname  null
		,PatientNo	 sysname  null
		,NHISNo		 sysname  null
		,Name		 sysname  null
		,Address	 sysname  null
		,Telephone	 sysname  null
		,Age		 sysname  null
		,Sex		 sysname  null
		,ProvDiag	 sysname  null
		,LabTests	 nvarchar(500) null
		,LabResult	 nvarchar(500) null
		,PnpalDiag	 sysname null
		,NewDiag	 bit	 null
		,OldDiag	 bit	 null
		,AddDiag	 sysname null
		,NewAddDiag	 bit	 null
		,OldAddDiag	 bit	 null
		,Pregnant	 char(1) not null default('N')
		,IsNHIS		 char(1) not null default('N')
		,DrugPresc	 nvarchar(4000) null
		,DrugGiven	 nvarchar(4000) null
		,AttendanceID bigint not null primary key
	)

	declare @Patients table
	(
		 PatientID		int not null primary key
		,EnrollDate		date not null
		,Cards			int not null default(0)
	)

	declare @Cards table
	(
		 PatientID		int not null primary key
		,Cards			int not null default(0)
	)

	insert @Attendance(AttendanceID,Date)
	select attendance_id, dbo.format$(a.start_Dt,'dd-MMM-yyyy') from  attendance a where a.Start_Dt between @begin_date and @end_date

	update a set
		 a.PatientNo = p.Folder_No
		,a.Name = p.First_Name +  isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name
		,a.Address = p.location
		,a.Telephone = p.Mobile_No
		,a.Age = datediff(year,p.Birth_dt,t.start_Dt)
		,a.Sex = p.Gender_ID
	from @Attendance a, attendance t, Patients p
	where a.AttendanceID = t.Attendance_ID
	and t.Patient_ID = p.Patient_ID
	
	update a set
		a.NHISNo = c.Card_No
	from @Attendance a, attendance t, Patient_Cards c, Payment_Modes m
	where a.AttendanceID = t.Attendance_ID
	and t.Card_ID = c.Card_ID
	and c.Payment_Mode_ID = m.Payment_Mode_ID
	and m.Billing_Module_ID = 2

	update @Attendance set
		IsNHIS = 'Y'
	where NHISNo is not null
	
	update @Attendance set
		Pregnant = 'Y'
	from @Attendance a, attendance c, Attendance_Types t
	where a.AttendanceID = c.Attendance_ID
	and c.Attendance_Type_ID = t.Attendance_Type_ID
	and t.sp_code ='ANC'

	update a set
		a.DrugPresc = dbo.FnGetReportString(a.AttendanceID,'DrugPresc')
	from @Attendance a
	
	update a set
		a.LabTests = dbo.FnGetReportString(a.AttendanceID,'LabReq')
	from @Attendance a

	update a set
		a.PnpalDiag = dbo.FnGetReportString(a.AttendanceID,'Diag')
	from @Attendance a
	
	update a set
		a.DrugGiven = dbo.FnGetReportString(a.AttendanceID,'DrugPresc')
	from @Attendance a
			
	select * from @Attendance
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_consumable_issued =====

CREATE proc [dbo].[sp_report_consumable_issued]
	 @begin_date date
	,@end_date   date
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,QtyIssued = dbo.format#(sum(i.qty),'#')
		 --,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 2
	and pc.Category_ID = 2
	and i.tran_type_id = 3
	--and i.rate > 0.01
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name
	--,dbo.format#(i.rate,'#.##')
	union all
	select
		  Category = null
		 ,Description = '***Total ***'
		 ,QtyIssued = null
		 --,UnitPrice	= null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 2
	and pc.Category_ID = 2
	and i.tran_type_id = 3
	----and i.rate > 0.01
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_consumable_sales_cash =====
create proc sp_report_consumable_sales_cash
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Qty = dbo.format#(sum(i.qty),'#')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 1
	and pc.Category_ID = 2
	and i.tran_type_id in (1,9)
	and i.payer	= 'P'
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name,dbo.format#(i.rate,'#.##')
		union all
	select
		  Category = null
		 ,Description = '***Total ***'
		 ,UnitPrice	= null
		 ,Qty = null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 1
	and pc.Category_ID = 2
	and i.tran_type_id in (1,9)
	and i.payer	= 'P'
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_consumable_sales_company =====
create proc  sp_report_consumable_sales_company
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Qty = dbo.format#(sum(i.qty),'#')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	,attendance a
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.tran_log_id = a.Tran_Log_ID
	and a.Billing_Module_ID = 4
	and i.warehouse_id  = 1
	and pc.Category_ID = 2
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name,dbo.format#(i.rate,'#.##')
		union all
	select
		  Category = null
		 ,Description = '***Total Consumables sold on NGO***'
		 ,UnitPrice	= null
		 ,Qty = null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	,attendance a
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.tran_log_id = a.Tran_Log_ID
	and a.Billing_Module_ID = 4
	and i.warehouse_id  = 1
	and pc.Category_ID = 2
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_consumable_sales_NGO =====
create proc sp_report_consumable_sales_NGO
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Qty = dbo.format#(sum(i.qty),'#')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	,attendance a
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.tran_log_id = a.Tran_Log_ID
	and a.Billing_Module_ID = 3
	and i.warehouse_id  = 1
	and pc.Category_ID = 2
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name,dbo.format#(i.rate,'#.##')
		union all
	select
		  Category = null
		 ,Description = '***Total Consumables sold on NGO***'
		 ,UnitPrice	= null
		 ,Qty = null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	,attendance a
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.tran_log_id = a.Tran_Log_ID
	and a.Billing_Module_ID = 3
	and i.warehouse_id  = 1
	and pc.Category_ID = 2

	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_consumable_sales_NHIS =====
create proc sp_report_consumable_sales_NHIS
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Qty = dbo.format#(sum(i.qty),'#')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 1
	and pc.Category_ID = 2
	and i.tran_type_id in (1,9)
	and i.payer	= 'A'
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name,dbo.format#(i.rate,'#.##')
		union all
	select
		  Category = null
		 ,Description = '***Total Consumables sold on NHIS***'
		 ,UnitPrice	= null
		 ,Qty = null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 1
	and pc.Category_ID = 2
	and i.tran_type_id in (1,9)
	and i.payer	= 'A'
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_consumables_purchased =====
CREATE proc sp_report_consumables_purchased
	 @begin_date date
	,@end_date   date
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Qty = dbo.format#(sum(i.qty),'#')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 2
	and pc.Category_ID = 2
	and i.tran_type_id = 2
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name,dbo.format#(i.rate,'#.##')
	union all
	select
		  Category = null
		 ,Description = '***Total ***'
		 ,UnitPrice	= null
		 ,Qty = null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 2
	and pc.Category_ID = 2
	and i.tran_type_id = 2
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_consumables_sales =====
create proc sp_report_consumables_sales
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select
		 Product = p.Name
		,NHISQty = dbo.format#(sum(case v.payer when 'A' then v.qty else 0 end),'#')
		,NHISAmt = dbo.format#(sum(case v.payer when 'A' then v.amt else 0 end),'#.##')
		,CashQty = dbo.format#(sum(case v.payer when 'P' then v.qty else 0 end),'#')
		,CashAmt = dbo.format#(sum(case v.payer when 'P' then v.amt else 0 end),'#.##')
		,TotalQty = dbo.format#(sum(v.qty),'#')
		,TotalAmt = dbo.format#(sum(v.amt),'#.##')
	from inventory v, Product_Packages pp, Product_Types pt, products p, Product_SubCategory ps, Product_Category pc
	where v.product_package_id = pp.Product_Package_ID
	and pp.Product_Package_ID = pt.Product_Type_ID
	and pt.Product_ID = p.Product_ID
	and p.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and pc.Category_ID = 2
	and v.tran_type_id = 1
	and v.qty > 0
	and v.date between @begin_date and @end_date
	group by p.Name
	order by p.Name asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.Sp_Report_Debtors =====
create proc Sp_Report_Debtors
(@begin_date date = '2018-01-01' , @end_date date = '2018-01-01')
as
begin
	select
		 [No] = row_number() over (order by t.Sort, t.Bal asc)
		,EnrollDate
		,FolderNo 
		,Name
		,Balance 
		,Age
		,Gender
		,Mobile
		,Location
		,CreatedBy 
		,CreatedOn 
	from
	(select
		 EnrollDate =  dbo.format$(p.Enroll_Dt,'dd-MMM-yy')
		,FolderNo = p.Folder_No
		,Name = p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name
		,Balance = dbo.format#(p.Balance2,'#.##')
		,Age = dbo.get_age(p.birth_dt,p.enroll_dt)
		,Gender = g.Description
		,Mobile = p.Mobile_No
		,Location = upper(p.location)
		,CreatedBy =  p.Create_by
		,CreatedOn =  dbo.format$(p.Create_Dt,'dd-MMM-yy hh:mm tt')
		,Bal = p.Balance2
		,Sort = 0
	from Patients p, Gender g
	where p.Gender_ID = g.Gender_ID
	and Balance2 < 0
	union all
	select
		 EnrollDate =  ''
		,FolderNo = ''
		,Name = 'Total Cost of Debt'
		,Balance = dbo.format#(sum(p.Balance2),'#.##')
		,Age = ''
		,Gender = ''
		,Mobile = ''
		,Location = ''
		,CreatedBy =  ''
		,CreatedOn =  ''
		,Bal = 0
		,Sort = 1
	from Patients p, Gender g
	where p.Gender_ID = g.Gender_ID
	and Balance2 < 0	
	) t
	order by t.Sort, t.Bal asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_drug_issued =====
CREATE proc sp_report_drug_issued
	 @begin_date date
	,@end_date   date
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,QtyIssued = dbo.format#(sum(i.qty),'#')
		 ,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 2
	and pc.Category_ID = 1
	and i.tran_type_id = 3
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name,dbo.format#(i.rate,'#.##')
	union all
	select
		  Category = null
		 ,Description = '***Total ***'
		 ,QtyIssued = null
		 ,UnitPrice	= null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 2
	and pc.Category_ID = 1
	and i.tran_type_id = 3
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_drug_sales =====
CREATE proc sp_report_drug_sales
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select
		 Product = p.Name
		,NHISQty = dbo.format#(sum(case v.payer when 'A' then v.qty else 0 end),'#')
		,NHISAmt = dbo.format#(sum(case v.payer when 'A' then v.amt else 0 end),'#.##')
		,CashQty = dbo.format#(sum(case v.payer when 'P' then v.qty else 0 end),'#')
		,CashAmt = dbo.format#(sum(case v.payer when 'P' then v.amt else 0 end),'#.##')
		,TotalQty = dbo.format#(sum(v.qty),'#')
		,TotalAmt = dbo.format#(sum(v.amt),'#.##')
	from inventory v, Product_Packages pp, Product_Types pt, products p, Product_SubCategory ps, Product_Category pc
	where v.product_package_id = pp.Product_Package_ID
	and pp.Product_Package_ID = pt.Product_Type_ID
	and pt.Product_ID = p.Product_ID
	and p.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and pc.Category_ID = 1
	and v.tran_type_id = 1
	and v.qty > 0
	and v.date between @begin_date and @end_date
	group by p.Name
	order by p.Name asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_drug_sales_cash =====
CREATE proc sp_report_drug_sales_cash
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Qty = dbo.format#(sum(i.qty),'#')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 1
	and pc.Category_ID = 1
	and i.tran_type_id in (1,9)
	and i.payer	= 'P'
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name,dbo.format#(i.rate,'#.##')
		union all
	select
		  Category = null
		 ,Description = '***Total Drugs Sold on Cash***'
		 ,UnitPrice	= null
		 ,Qty = null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 1
	and pc.Category_ID = 1
	and i.tran_type_id in (1,9)
	and i.payer	= 'P'
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_drug_sales_company =====

create proc sp_report_drug_sales_company
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Qty = dbo.format#(sum(i.qty),'#')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	,attendance a
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.tran_log_id = a.Tran_Log_ID
	and a.Billing_Module_ID = 4
	and i.warehouse_id  = 1
	and pc.Category_ID = 1
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name,dbo.format#(i.rate,'#.##')
		union all
	select
		  Category = null
		 ,Description = '***Total Consumables sold on NGO***'
		 ,UnitPrice	= null
		 ,Qty = null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	,attendance a
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.tran_log_id = a.Tran_Log_ID
	and a.Billing_Module_ID = 4
	and i.warehouse_id  = 1
	and pc.Category_ID = 1
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_drug_sales_NGO =====
create proc sp_report_drug_sales_NGO
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Qty = dbo.format#(sum(i.qty),'#')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	,attendance a
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.tran_log_id = a.Tran_Log_ID
	and a.Billing_Module_ID = 3
	and i.warehouse_id  = 1
	and pc.Category_ID = 1
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name,dbo.format#(i.rate,'#.##')
		union all
	select
		  Category = null
		 ,Description = '***Total Consumables sold on NGO***'
		 ,UnitPrice	= null
		 ,Qty = null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	,attendance a
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.tran_log_id = a.Tran_Log_ID
	and a.Billing_Module_ID = 3
	and i.warehouse_id  = 1
	and pc.Category_ID = 1
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_drug_sales_NHIS =====
CREATE proc sp_report_drug_sales_NHIS
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Qty = dbo.format#(sum(i.qty),'#')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 1
	and pc.Category_ID = 1
	and i.tran_type_id in (1,9)
	and i.payer	= 'A'
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name,dbo.format#(i.rate,'#.##')
		union all
	select
		  Category = null
		 ,Description = '***Total Drugs Sold on NHIS***'
		 ,UnitPrice	= null
		 ,Qty = null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 1
	and pc.Category_ID = 1
	and i.tran_type_id in (1,9)
	and i.payer	= 'A'
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_drug_trans =====
CREATE proc sp_report_drug_trans
	 @begin_date date
	,@end_date   date
as
begin
	select
		  Category = pc.Name
		 ,Description = pt.Name
		 ,UnitPrice	= dbo.format#(i.rate,'#.##')
		 ,Qty = dbo.format#(sum(i.qty),'#')
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 2
	and pc.Category_ID = 1
	and i.tran_type_id = 2
	and i.date between @begin_date and @end_date
	group by pc.Name,pt.Name,dbo.format#(i.rate,'#.##')
		union all
	select
		  Category = null
		 ,Description = '***Total ***'
		 ,UnitPrice	= null
		 ,Qty = null
		 ,Amount = dbo.format#(sum(i.qty * i.rate),'#.##')
	from inventory i, Product_Packages pp
	,Product_Types pt, Packages p, products pd
	,Product_SubCategory psc, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID =  pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and pt.Product_ID = pd.Product_ID
	and pd.SubCategory_ID = psc.SubCategory_ID
	and psc.Category_ID = pc.Category_ID
	and i.warehouse_id  = 2
	and pc.Category_ID = 1
	and i.tran_type_id = 2
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_drug_trans_old =====


create proc sp_report_drug_trans_old
	 @begin_date date = '2014-07-01'
	,@end_date   date = '2014-12-01'
as
begin
	declare @rpt table
		(id					int identity primary key	
		,Description		varchar(300)
		,QtyPurchased		int
		,AmtPurchased		decimal(20,6)
		,QtyTrfOut			int
		,AmtTrfOut			decimal(20,6)
		,QtyTrfIn			int
		,AmtTrfIn			decimal(20,6)
		,QtyExpired			int
		,AmtExpired			decimal(20,6)
		,QtyDamaged			int
		,AmtDamaged			decimal(20,6)
		,QtySold			int
		,AmtSold			decimal(20,6)
		,QtySoldOnCash		int
		,AmtSoldOnCash		decimal(20,6)
		,QtySoldOnNhis		int
		,AmtSoldOnNhis		decimal(20,6)
		,QtySoldToNGO		int
		,AmtSoldToNGO		decimal(20,6)
		,QtySoldToCreditors int
		,AmtSoldToCreditors decimal(20,6))


	declare @inv table
		(inventory_id	bigint identity primary key
		,product_id		int
		,tran_type_id	int
		,qty			int
		,amt			decimal(20,6)
		,effect			smallint
		,mode			int)

	declare @prod table
		(product_id		int			 not null primary key
		,description	varchar(500) not null)

		insert into @prod(product_id, description)
		select
			 pp.Product_Package_ID
			,Description	= p.Name
		from Product_Packages pp
		,Product_Types pt
		,Products p
		where pt.Product_Type_ID = pp.Product_Type_ID
		and pt.Product_ID	= p.Product_ID
		order by p.Name


	insert into @inv(product_id,tran_type_id,qty,amt,effect,mode)
	select
		 i.product_package_id
		,tran_type_id = t.Tran_Type_ID
		,i.qty
		,i.amt
		,effect = t.Value
		,mode = (select Billing_Module_ID from attendance where tran_log_id = l.Tran_Log_ID)
	 from inventory i, Item_Tran_Log l, Tran_Types t
	 where i.tran_log_id = l.Tran_Log_ID
	 and l.Tran_Type_ID = t.Tran_Type_ID
	 and i.date between @begin_date and  @end_date
	 and i.warehouse_id = dbo.My_WareHouse_ID()
 
	 insert into @rpt
		 (Description
		,QtyPurchased
		,AmtPurchased
		,QtyTrfOut
		,AmtTrfOut
		,QtyTrfIn
		,AmtTrfIn
		,QtyExpired
		,AmtExpired
		,QtyDamaged
		,AmtDamaged
		,QtySold
		,AmtSold
		,QtySoldOnCash
		,AmtSoldOnCash
		,QtySoldOnNhis
		,AmtSoldOnNhis
		,QtySoldToNGO
		,AmtSoldToNGO
		,QtySoldToCreditors
		,AmtSoldToCreditors )
	 select 
		 Description = p.description
		,QtyPurchased = (select isnull(sum(qty),0) from @inv where tran_type_id = 2 and product_id = p.product_id)
		,AmtPurchased = (select isnull(sum(amt),0)  from @inv where tran_type_id = 2 and product_id = p.product_id)
		,QtyTrfOut= (select isnull(sum(qty),0) from @inv where tran_type_id = 3 and product_id = p.product_id)
		,AmtTrfOut = (select isnull(sum(amt),0)  from @inv where tran_type_id = 3 and product_id = p.product_id)
		,QtyTrfIn= (select isnull(sum(qty),0) from @inv where tran_type_id = 4 and product_id = p.product_id)
		,AmtTrfIn = (select isnull(sum(amt),0)  from @inv where tran_type_id = 4 and product_id = p.product_id)
		,QtyExpired	  = (select isnull(sum(qty),0) from @inv where tran_type_id = 8 and product_id = p.product_id)
		,AmtExpired	  = (select isnull(sum(amt),0)  from @inv where tran_type_id = 8 and product_id = p.product_id)
		,QtyDamaged  = (select isnull(sum(qty),0) from @inv where tran_type_id = 5 and product_id = p.product_id)
		,AmtDamaged	  = (select isnull(sum(amt),0)  from @inv where tran_type_id = 5 and product_id = p.product_id)
		,QtySold	  = (select isnull(sum(qty),0) from @inv where tran_type_id = 1 and product_id = p.product_id)
		,AmtSold	  = (select isnull(sum(amt),0)  from @inv where tran_type_id = 1 and product_id = p.product_id)
		,QtySoldOnCash = (select isnull(sum(qty),0)  from @inv where mode = 1 and product_id = p.product_id)
		,AmtSoldOnCash = (select isnull(sum(amt),0) from @inv where mode = 1 and product_id = p.product_id)
		,QtySoldOnNhis = (select isnull(sum(qty),0)  from @inv where mode = 2 and product_id = p.product_id)
		,AmtSoldOnNhis = (select isnull(sum(amt),0) from @inv where mode = 2 and product_id = p.product_id)
		,QtySoldToNGO = (select isnull(sum(qty),0) from @inv where mode = 3 and product_id = p.product_id)
		,AmtSoldToNGO = (select isnull(sum(amt),0) from @inv where mode = 3 and product_id = p.product_id)
		,QtySoldToCreditors = (select isnull(sum(qty),0) from @inv where mode = 4 and product_id = p.product_id)
		,AmtSoldToCreditors = (select isnull(sum(amt),0) from @inv where mode = 4 and product_id = p.product_id)
	 from @prod p

	insert into @rpt
		(Description
		,AmtPurchased
		,AmtTrfOut
		,AmtTrfIn
		,AmtExpired
		,AmtDamaged
		,AmtSold
		,AmtSoldOnCash
		,AmtSoldOnNhis
		,AmtSoldToNGO
		,AmtSoldToCreditors)
		  select 
				 Description		= ' *** ' +  w.Name + ' Totals *** '
				,AmtPurchased		= (select isnull(sum(amt),0)  from @inv where tran_type_id = 2)
				,AmtTrfOut			= (select isnull(sum(amt),0)  from @inv where tran_type_id = 3)
				,AmtTrfIn			= (select isnull(sum(amt),0)  from @inv where tran_type_id = 4)
				,AmtExpired			= (select isnull(sum(amt),0)  from @inv where tran_type_id = 8)
				,AmtDamaged			= (select isnull(sum(amt),0)  from @inv where tran_type_id = 5)
				,AmtSold			= (select isnull(sum(amt),0)  from @inv where tran_type_id = 1 )
				,AmtSoldOnCash		= (select isnull(sum(amt),0) from @inv where mode = 1)
				,AmtSoldOnNhis		= (select isnull(sum(amt),0) from @inv where mode = 2)
				,AmtSoldToNGO		= (select isnull(sum(amt),0) from @inv where mode = 3)
				,AmtSoldToCreditors = (select isnull(sum(amt),0) from @inv where mode = 4)
		from WareHouses w
		where w.WareHouse_ID = dbo.My_WareHouse_ID()

		select 
			 Description = Description
			,QtyPurchased = dbo.format#(QtyPurchased, '#')
			,AmtPurchased = dbo.format#(AmtPurchased, '#.##')
			,QtyTrfOut = dbo.format#(QtyTrfOut, '#')
			,AmtTrfOut = dbo.format#(AmtTrfOut, '#.##')
			,QtyTrfIn = dbo.format#(QtyTrfIn, '#')
			,AmtTrfIn = dbo.format#(AmtTrfIn, '#.##')
			,QtyExpired = dbo.format#(QtyExpired, '#')
			,AmtExpired = dbo.format#(AmtExpired, '#.##')
			,QtyDamaged = dbo.format#(QtyDamaged, '#')
			,AmtDamaged = dbo.format#(AmtDamaged, '#.##')
			,QtySold = dbo.format#(QtySold, '#')
			,AmtSold = dbo.format#(AmtSold, '#.##')
			,QtySoldOnCash = dbo.format#(QtySoldOnCash, '#')
			,AmtSoldOnCash = dbo.format#(AmtSoldOnCash, '#.##')
			,QtySoldOnNhis = dbo.format#(QtySoldOnNhis, '#')
			,AmtSoldOnNhis = dbo.format#(AmtSoldOnNhis, '#.##')
			,QtySoldToNGO = dbo.format#(QtySoldToNGO, '#')
			,AmtSoldToNGO = dbo.format#(AmtSoldToNGO, '#.##')
			,QtySoldToCreditors = dbo.format#(QtySoldToCreditors, '#')
			,AmtSoldToCreditors = dbo.format#(AmtSoldToCreditors, '#.##')
		from @rpt

end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_lab_cases =====

CREATE proc sp_report_lab_cases
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select
		 s.Code
		,s.Description
		,Cases = count(1)
		,[Male +ve] = sum(case when dbo.FnGetServiceResult(v.attendance_service_id) = 'P' and p.Gender_ID = 'M' then 1 else 0 end)
		,[Female +ve] = sum(case when dbo.FnGetServiceResult(v.attendance_service_id) = 'P' and p.Gender_ID = 'F' then 1 else 0 end)
		,[Total +ve] = sum(case when dbo.FnGetServiceResult(v.attendance_service_id) = 'P' then 1 else 0 end)
		,[Male -ve] = sum(case when dbo.FnGetServiceResult(v.attendance_service_id) = 'N' and p.Gender_ID = 'M' then 1 else 0 end)
		,[Female -ve] = sum(case when dbo.FnGetServiceResult(v.attendance_service_id) = 'N' and p.Gender_ID = 'F' then 1 else 0 end)
		,[Total -ve] = sum(case when dbo.FnGetServiceResult(v.attendance_service_id) = 'N' then 1 else 0 end)
		,Unknown = sum(case when dbo.FnGetServiceResult(v.attendance_service_id) = 'U' then 1 else 0 end)
	from attendance a
	,Patients p
	,Attendance_Service v
	,Service_List s, Attendance_Status t
	,Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Status_ID = t.Status_ID
	and a.Patient_ID = p.Patient_ID
	and t.Has_Value = 1
	and g.Group_ID = 2
	and a.Start_Dt between  @begin_date and @end_date
	group by s.Code,s.Description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Report_LabHIVMonthlyReturns =====
CREATE proc [dbo].[sp_Report_LabHIVMonthlyReturns]
(@begin_date date, @end_date date)
as
begin
	declare 
		 @BeginDate date = @begin_date
		,@EndDate   date = @end_date

	declare @ServiceGroups Table
	(
		 ServiceID		int not null primary key
		,GroupID		tinyint not null
		,TestName		varchar(200) not null
		,HasResult		bit		not null default(0)
	)

	declare @data Table
	(
		 EnumValue	bigint not null primary key
		,AttendanceID bigint not null
		,ServiceID	int		not null
		,Gender		char(1)	not null
		,Result		char(1) not null default('')
		,AgeInYears	int not null default(0)
		,[0-9yrs]	int not null default(0)
		,[10-14yrs]	int not null default(0)
		,[15-19yrs]	int not null default(0)
		,[20-24yrs]	int not null default(0)
		,[25-29yrs]	int not null default(0)
		,[30-34yrs]	int not null default(0)
		,[35-39yrs]	int not null default(0)
		,[40-44yrs]	int not null default(0)
		,[45-49yrs]	int not null default(0)
		,[50+]		int not null default(0)
	)

	declare @Display Table
	(
		 ID			tinyint identity  primary key
		,Gender		nvarchar(50) not null default('')
		,Indicators	nvarchar(200) not null
		,[0-9yrs]	int not null default(0)
		,[10-14yrs]	int not null default(0)
		,[15-19yrs]	int not null default(0)
		,[20-24yrs]	int not null default(0)
		,[25-29yrs]	int not null default(0)
		,[30-34yrs]	int not null default(0)
		,[35-39yrs]	int not null default(0)
		,[40-44yrs]	int not null default(0)
		,[45-49yrs]	int not null default(0)
		,[50+]		int not null default(0)
		,Total		int not null default(0)
	)

	insert @ServiceGroups(GroupID,TestName,ServiceID,HasResult) values
		 (4, 'HIV',1354,1)
		,(4, 'HIV',605,1)


	insert @data(EnumValue,AttendanceID,ServiceID,AgeInYears,Gender) 
	select 
		 EnumValue	= a.Attendance_Service_ID
		,AttendanceID = a.Attendance_ID
		,ServiceID = g.ServiceID
		,AgeInYears = datediff(year,p.birth_Dt,a.service_dt)
		,p.Gender_ID
	from Attendance_Service a, Attendance t, Patients p, @ServiceGroups g
	where a.Attendance_ID = t.Attendance_ID
	and t.Patient_ID = p.Patient_ID
	and a.Service_ID = g.ServiceID
	and a.Service_Dt between @BeginDate and @EndDate
	and g.HasResult = 1

	update @data 
		set Result = 'N'
	where EnumValue in
	(select  
		d.EnumValue
	from @data d, attendance_service_results r
	where d.EnumValue = r.attendance_service_id
	and (r.result LIKE 'NON%' or r.result LIKE 'NEG%')
	and d.Result = '')

	--update @data 
	--	set Result = 'P'
	--where EnumValue in
	--(select  
	--	d.EnumValue
	--from @data d, attendance_service_results r
	--where d.EnumValue = r.attendance_service_id
	--and r.result like '%POS%'
	--and d.Result = '')

	--update @data 
	--	set Result = 'P'
	--where EnumValue in
	--(select  
	--	d.EnumValue
	--from @data d, attendance_service_results r
	--where d.EnumValue = r.attendance_service_id
	--and r.result like 'REACT%'
	--and d.Result = '')

	update @data set Result = 'P' where Result = ''

	update @data set
		 [0-9yrs]	= (case when AgeInYears between 0 and 9 then 1 else 0 end)
		,[10-14yrs] = (case when AgeInYears between 10 and 14 then 1 else 0 end)
		,[15-19yrs] = (case when AgeInYears between 15 and 19 then 1 else 0 end)
		,[20-24yrs] = (case when AgeInYears between 20 and 24 then 1 else 0 end)
		,[25-29yrs] = (case when AgeInYears between 25 and 29 then 1 else 0 end)
		,[30-34yrs] = (case when AgeInYears between 30 and 34 then 1 else 0 end)
		,[35-39yrs] = (case when AgeInYears between 35 and 39 then 1 else 0 end)
		,[40-44yrs] = (case when AgeInYears between 40 and 44 then 1 else 0 end)
		,[45-49yrs] = (case when AgeInYears between 45 and 49 then 1 else 0 end)
		,[50+]	= (case when AgeInYears > 49 then 1 else 0 end)


	insert @Display(Gender,Indicators,[0-9yrs],[10-14yrs],[15-19yrs],[20-24yrs],[25-29yrs],[30-34yrs],[35-39yrs],[40-44yrs],[45-49yrs],[50+],[Total])
	select
		 Gender		= 'FEMALE'
		,Indicators = 'NEGATIVE'
		,[0-9yrs]	= isnull(sum([0-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-19yrs] = isnull(sum([15-19yrs]), 0)
		,[20-24yrs] = isnull(sum([20-24yrs]), 0)
		,[25-29yrs] = isnull(sum([25-29yrs]), 0)
		,[30-34yrs] = isnull(sum([30-34yrs]), 0)
		,[35-39yrs] = isnull(sum([35-39yrs]), 0)
		,[40-44yrs] = isnull(sum([40-44yrs]), 0)
		,[45-49yrs] = isnull(sum([45-49yrs]), 0)
		,[50+]		= isnull(sum([50+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'F'
	and Result = 'N'

	insert @Display(Gender,Indicators,[0-9yrs],[10-14yrs],[15-19yrs],[20-24yrs],[25-29yrs],[30-34yrs],[35-39yrs],[40-44yrs],[45-49yrs],[50+],[Total])
	select
		 Gender		= 'FEMALE'
		,Indicators = 'POSITIVE'
		,[0-9yrs]	= isnull(sum([0-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-19yrs] = isnull(sum([15-19yrs]), 0)
		,[20-24yrs] = isnull(sum([20-24yrs]), 0)
		,[25-29yrs] = isnull(sum([25-29yrs]), 0)
		,[30-34yrs] = isnull(sum([30-34yrs]), 0)
		,[35-39yrs] = isnull(sum([35-39yrs]), 0)
		,[40-44yrs] = isnull(sum([40-44yrs]), 0)
		,[45-49yrs] = isnull(sum([45-49yrs]), 0)
		,[50+]		= isnull(sum([50+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'F'
	and Result = 'P'

	insert @Display(Gender,Indicators,[0-9yrs],[10-14yrs],[15-19yrs],[20-24yrs],[25-29yrs],[30-34yrs],[35-39yrs],[40-44yrs],[45-49yrs],[50+],[Total])
	select
		 Gender		= 'MALE'
		,Indicators = 'NEGATIVE'
		,[0-9yrs]	= isnull(sum([0-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-19yrs] = isnull(sum([15-19yrs]), 0)
		,[20-24yrs] = isnull(sum([20-24yrs]), 0)
		,[25-29yrs] = isnull(sum([25-29yrs]), 0)
		,[30-34yrs] = isnull(sum([30-34yrs]), 0)
		,[35-39yrs] = isnull(sum([35-39yrs]), 0)
		,[40-44yrs] = isnull(sum([40-44yrs]), 0)
		,[45-49yrs] = isnull(sum([45-49yrs]), 0)
		,[50+]		= isnull(sum([50+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'M'
	and Result = 'N'

	insert @Display(Gender,Indicators,[0-9yrs],[10-14yrs],[15-19yrs],[20-24yrs],[25-29yrs],[30-34yrs],[35-39yrs],[40-44yrs],[45-49yrs],[50+],[Total])
	select
		 Gender		= 'MALE'
		,Indicators = 'POSITIVE'
		,[0-9yrs]	= isnull(sum([0-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-19yrs] = isnull(sum([15-19yrs]), 0)
		,[20-24yrs] = isnull(sum([20-24yrs]), 0)
		,[25-29yrs] = isnull(sum([25-29yrs]), 0)
		,[30-34yrs] = isnull(sum([30-34yrs]), 0)
		,[35-39yrs] = isnull(sum([35-39yrs]), 0)
		,[40-44yrs] = isnull(sum([40-44yrs]), 0)
		,[45-49yrs] = isnull(sum([45-49yrs]), 0)
		,[50+]		= isnull(sum([50+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'M'
	and Result = 'P'
	select * from @Display

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Report_LabMalariaBFMonthlyReturns =====

CREATE proc [dbo].[sp_Report_LabMalariaBFMonthlyReturns]
(@begin_date date, @end_date date)
as
begin
	declare 
		 @BeginDate date = @begin_date
		,@EndDate   date = @end_date

	declare @ServiceGroups Table
	(
		 ServiceID		int not null primary key
		,GroupID		tinyint not null
		,TestName		varchar(200) not null
		,HasResult		bit		not null default(0)
	)

	declare @data Table
	(
		 EnumValue	bigint not null primary key
		,AttendanceID bigint not null
		,ServiceID	int		not null
		,Gender		char(1)	not null
		,Result		char(1) not null default('')
		,AgeInDays	int not null default(0)
		,AgeInMonths	int not null default(0)
		,AgeInYears	int not null default(0)
		,[0-28days]	int not null default(0)
		,[1-11month]	int not null default(0)
		,[1-4yrs]	int not null default(0)
		,[5-9yrs]	int not null default(0)
		,[10-14yrs]	int not null default(0)
		,[15-17yrs]	int not null default(0)
		,[18-19yrs]	int not null default(0)
		,[20-34yrs]	int not null default(0)
		,[35-49yrs]	int not null default(0)
		,[50-59yrs]	int not null default(0)
		,[60-69yrs]	int not null default(0)
		,[70+]		int not null default(0)
	)

	declare @Display Table
	(
		 ID			tinyint identity  primary key
		,Gender		nvarchar(50) not null default('')
		,Indicators	nvarchar(200) not null
		,[0-28days]	int not null default(0)
		,[1-11month]	int not null default(0)
		,[1-4yrs]	int not null default(0)
		,[5-9yrs]	int not null default(0)
		,[10-14yrs]	int not null default(0)
		,[15-17yrs]	int not null default(0)
		,[18-19yrs]	int not null default(0)
		,[20-34yrs]	int not null default(0)
		,[35-49yrs]	int not null default(0)
		,[50-59yrs]	int not null default(0)
		,[60-69yrs]	int not null default(0)
		,[70+]		int not null default(0)
		,Total		int not null default(0)
	)

	insert @ServiceGroups(GroupID,TestName,ServiceID,HasResult) values
		 (4, 'MALARIA',698,1)

	insert @data(EnumValue,AttendanceID,ServiceID,AgeInYears,AgeInMonths,AgeInDays,Gender) 
	select 
		 EnumValue	= a.Attendance_Service_ID
		,AttendanceID = a.Attendance_ID
		,ServiceID = g.ServiceID
		,AgeInYears = datediff(year,p.birth_Dt,a.service_dt)
		,AgeInMonths  = datediff(month,p.birth_Dt,a.service_dt)
		,AgeInDays  = datediff(day,p.birth_Dt,a.service_dt)
		,p.Gender_ID
	from Attendance_Service a, Attendance t, Patients p, @ServiceGroups g
	where a.Attendance_ID = t.Attendance_ID
	and t.Patient_ID = p.Patient_ID
	and a.Service_ID = g.ServiceID
	and a.Service_Dt between @BeginDate and @EndDate
	and g.HasResult = 1

	update @data 
		set Result = 'N'
	where EnumValue in
	(select  
		d.EnumValue
	from @data d, attendance_service_results r
	where d.EnumValue = r.attendance_service_id
	and r.result like 'NO%'
	and d.Result = '')

	--update @data 
	--	set Result = 'P'
	--where EnumValue in
	--(select  
	--	d.EnumValue
	--from @data d, attendance_service_results r
	--where d.EnumValue = r.attendance_service_id
	--and r.result like '%POS%'
	--and d.Result = '')

	--update @data 
	--	set Result = 'P'
	--where EnumValue in
	--(select  
	--	d.EnumValue
	--from @data d, attendance_service_results r
	--where d.EnumValue = r.attendance_service_id
	--and r.result like 'REACT%'
	--and d.Result = '')

	update @data set Result = 'P' where Result = ''

	update @data set
		 [0-28days]	= (case when AgeInDays <= 28 then 1 else 0 end)
		,[1-11month]	= (case when AgeInMonths between 1 and 11 then 1 else 0 end)
		,[1-4yrs]	= (case when AgeInYears between 1 and 4 then 1 else 0 end)
		,[5-9yrs]	= (case when AgeInYears between 5 and 9 then 1 else 0 end)
		,[10-14yrs] = (case when AgeInYears between 10 and 14 then 1 else 0 end)
		,[15-17yrs] = (case when AgeInYears between 15 and 17 then 1 else 0 end)
		,[18-19yrs] = (case when AgeInYears between 18 and 19 then 1 else 0 end)
		,[20-34yrs] = (case when AgeInYears between 20 and 34 then 1 else 0 end)
		,[35-49yrs] = (case when AgeInYears between 35 and 49 then 1 else 0 end)
		,[50-59yrs] = (case when AgeInYears between 50 and 59 then 1 else 0 end)
		,[60-69yrs] = (case when AgeInYears between 60 and 69 then 1 else 0 end)
		,[70+]	= (case when AgeInYears >= 70 then 1 else 0 end)


	insert @Display(Gender,Indicators,[0-28days],[1-11month],[1-4yrs],[5-9yrs],[10-14yrs],[15-17yrs],[18-19yrs],[20-34yrs],[35-49yrs],[50-59yrs],[60-69yrs],[70+],[Total])
	select
		 Gender		= 'FEMALE'
		,Indicators = 'NEGATIVE'
		,[0-28days]	= isnull(sum([0-28days]), 0)
		,[1-11month]	= isnull(sum([1-11month]), 0)
		,[1-4yrs]	= isnull(sum([1-4yrs]), 0)
		,[5-9yrs] = isnull(sum([5-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-17yrs] = isnull(sum([15-17yrs]), 0)
		,[18-19yrs] = isnull(sum([18-19yrs]), 0)
		,[20-34yrs] = isnull(sum([20-34yrs]), 0)
		,[35-49yrs] = isnull(sum([35-49yrs]), 0)
		,[50-59yrs] = isnull(sum([50-59yrs]), 0)
		,[60-69yrs] = isnull(sum([60-69yrs]), 0)
		,[70+]		= isnull(sum([70+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'F'
	and Result = 'N'

	insert @Display(Gender,Indicators,[0-28days],[1-11month],[1-4yrs],[5-9yrs],[10-14yrs],[15-17yrs],[18-19yrs],[20-34yrs],[35-49yrs],[50-59yrs],[60-69yrs],[70+],[Total])
	select
		 Gender		= 'FEMALE'
		,Indicators = 'POSITIVE'
		,[0-28days]	= isnull(sum([0-28days]), 0)
		,[1-11month]	= isnull(sum([1-11month]), 0)
		,[1-4yrs]	= isnull(sum([1-4yrs]), 0)
		,[5-9yrs] = isnull(sum([5-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-17yrs] = isnull(sum([15-17yrs]), 0)
		,[18-19yrs] = isnull(sum([18-19yrs]), 0)
		,[20-34yrs] = isnull(sum([20-34yrs]), 0)
		,[35-49yrs] = isnull(sum([35-49yrs]), 0)
		,[50-59yrs] = isnull(sum([50-59yrs]), 0)
		,[60-69yrs] = isnull(sum([60-69yrs]), 0)
		,[70+]		= isnull(sum([70+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'F'
	and Result = 'P'

	insert @Display(Gender,Indicators,[0-28days],[1-11month],[1-4yrs],[5-9yrs],[10-14yrs],[15-17yrs],[18-19yrs],[20-34yrs],[35-49yrs],[50-59yrs],[60-69yrs],[70+],[Total])
	select
		 Gender		= 'MALE'
		,Indicators = 'NEGATIVE'
		,[0-28days]	= isnull(sum([0-28days]), 0)
		,[1-11month]	= isnull(sum([1-11month]), 0)
		,[1-4yrs]	= isnull(sum([1-4yrs]), 0)
		,[5-9yrs] = isnull(sum([5-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-17yrs] = isnull(sum([15-17yrs]), 0)
		,[18-19yrs] = isnull(sum([18-19yrs]), 0)
		,[20-34yrs] = isnull(sum([20-34yrs]), 0)
		,[35-49yrs] = isnull(sum([35-49yrs]), 0)
		,[50-59yrs] = isnull(sum([50-59yrs]), 0)
		,[60-69yrs] = isnull(sum([60-69yrs]), 0)
		,[70+]		= isnull(sum([70+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'M'
	and Result = 'N'

	insert @Display(Gender,Indicators,[0-28days],[1-11month],[1-4yrs],[5-9yrs],[10-14yrs],[15-17yrs],[18-19yrs],[20-34yrs],[35-49yrs],[50-59yrs],[60-69yrs],[70+],[Total])
	select
		 Gender		= 'MALE'
		,Indicators = 'POSITIVE'
		,[0-28days]	= isnull(sum([0-28days]), 0)
		,[1-11month]	= isnull(sum([1-11month]), 0)
		,[1-4yrs]	= isnull(sum([1-4yrs]), 0)
		,[5-9yrs] = isnull(sum([5-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-17yrs] = isnull(sum([15-17yrs]), 0)
		,[18-19yrs] = isnull(sum([18-19yrs]), 0)
		,[20-34yrs] = isnull(sum([20-34yrs]), 0)
		,[35-49yrs] = isnull(sum([35-49yrs]), 0)
		,[50-59yrs] = isnull(sum([50-59yrs]), 0)
		,[60-69yrs] = isnull(sum([60-69yrs]), 0)
		,[70+]		= isnull(sum([70+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'M'
	and Result = 'P'

	select * from @Display

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Report_LabMalariaRDTMonthlyReturns =====
CREATE proc [dbo].[sp_Report_LabMalariaRDTMonthlyReturns]
(@begin_date date, @end_date date)
as
begin
	declare 
		 @BeginDate date = @begin_date
		,@EndDate   date = @end_date

	declare @ServiceGroups Table
	(
		 ServiceID		int not null primary key
		,GroupID		tinyint not null
		,TestName		varchar(200) not null
		,HasResult		bit		not null default(0)
	)

	declare @data Table
	(
		 EnumValue	bigint not null primary key
		,AttendanceID bigint not null
		,ServiceID	int		not null
		,Gender		char(1)	not null
		,Result		char(1) not null default('')
		,AgeInDays	int not null default(0)
		,AgeInMonths	int not null default(0)
		,AgeInYears	int not null default(0)
		,[0-28days]	int not null default(0)
		,[1-11month]	int not null default(0)
		,[1-4yrs]	int not null default(0)
		,[5-9yrs]	int not null default(0)
		,[10-14yrs]	int not null default(0)
		,[15-17yrs]	int not null default(0)
		,[18-19yrs]	int not null default(0)
		,[20-34yrs]	int not null default(0)
		,[35-49yrs]	int not null default(0)
		,[50-59yrs]	int not null default(0)
		,[60-69yrs]	int not null default(0)
		,[70+]		int not null default(0)
	)

	declare @Display Table
	(
		 ID			tinyint identity  primary key
		,Gender		nvarchar(50) not null default('')
		,Indicators	nvarchar(200) not null
		,[0-28days]	int not null default(0)
		,[1-11month]	int not null default(0)
		,[1-4yrs]	int not null default(0)
		,[5-9yrs]	int not null default(0)
		,[10-14yrs]	int not null default(0)
		,[15-17yrs]	int not null default(0)
		,[18-19yrs]	int not null default(0)
		,[20-34yrs]	int not null default(0)
		,[35-49yrs]	int not null default(0)
		,[50-59yrs]	int not null default(0)
		,[60-69yrs]	int not null default(0)
		,[70+]		int not null default(0)
		,Total		int not null default(0)
	)

	insert @ServiceGroups(GroupID,TestName,ServiceID,HasResult) values
		 (4, 'MALARIA',1359,1)

	insert @data(EnumValue,AttendanceID,ServiceID,AgeInYears,AgeInMonths,AgeInDays,Gender) 
	select 
		 EnumValue	= a.Attendance_Service_ID
		,AttendanceID = a.Attendance_ID
		,ServiceID = g.ServiceID
		,AgeInYears = datediff(year,p.birth_Dt,a.service_dt)
		,AgeInMonths  = datediff(month,p.birth_Dt,a.service_dt)
		,AgeInDays  = datediff(day,p.birth_Dt,a.service_dt)
		,p.Gender_ID
	from Attendance_Service a, Attendance t, Patients p, @ServiceGroups g
	where a.Attendance_ID = t.Attendance_ID
	and t.Patient_ID = p.Patient_ID
	and a.Service_ID = g.ServiceID
	and a.Service_Dt between @BeginDate and @EndDate
	and g.HasResult = 1

	update @data 
		set Result = 'N'
	where EnumValue in
	(select  
		d.EnumValue
	from @data d, attendance_service_results r
	where d.EnumValue = r.attendance_service_id
	and r.result like '%Negative%'
	and d.Result = '')

	--update @data 
	--	set Result = 'P'
	--where EnumValue in
	--(select  
	--	d.EnumValue
	--from @data d, attendance_service_results r
	--where d.EnumValue = r.attendance_service_id
	--and r.result like '%POS%'
	--and d.Result = '')

	--update @data 
	--	set Result = 'P'
	--where EnumValue in
	--(select  
	--	d.EnumValue
	--from @data d, attendance_service_results r
	--where d.EnumValue = r.attendance_service_id
	--and r.result like 'REACT%'
	--and d.Result = '')

	update @data set Result = 'P' where Result = ''

	update @data set
		 [0-28days]	= (case when AgeInDays <= 28 then 1 else 0 end)
		,[1-11month]	= (case when AgeInMonths between 1 and 11 then 1 else 0 end)
		,[1-4yrs]	= (case when AgeInYears between 1 and 4 then 1 else 0 end)
		,[5-9yrs]	= (case when AgeInYears between 5 and 9 then 1 else 0 end)
		,[10-14yrs] = (case when AgeInYears between 10 and 14 then 1 else 0 end)
		,[15-17yrs] = (case when AgeInYears between 15 and 17 then 1 else 0 end)
		,[18-19yrs] = (case when AgeInYears between 18 and 19 then 1 else 0 end)
		,[20-34yrs] = (case when AgeInYears between 20 and 34 then 1 else 0 end)
		,[35-49yrs] = (case when AgeInYears between 35 and 49 then 1 else 0 end)
		,[50-59yrs] = (case when AgeInYears between 50 and 59 then 1 else 0 end)
		,[60-69yrs] = (case when AgeInYears between 60 and 69 then 1 else 0 end)
		,[70+]	= (case when AgeInYears >= 70 then 1 else 0 end)


	insert @Display(Gender,Indicators,[0-28days],[1-11month],[1-4yrs],[5-9yrs],[10-14yrs],[15-17yrs],[18-19yrs],[20-34yrs],[35-49yrs],[50-59yrs],[60-69yrs],[70+],[Total])
	select
		 Gender		= 'FEMALE'
		,Indicators = 'NEGATIVE'
		,[0-28days]	= isnull(sum([0-28days]), 0)
		,[1-11month]	= isnull(sum([1-11month]), 0)
		,[1-4yrs]	= isnull(sum([1-4yrs]), 0)
		,[5-9yrs] = isnull(sum([5-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-17yrs] = isnull(sum([15-17yrs]), 0)
		,[18-19yrs] = isnull(sum([18-19yrs]), 0)
		,[20-34yrs] = isnull(sum([20-34yrs]), 0)
		,[35-49yrs] = isnull(sum([35-49yrs]), 0)
		,[50-59yrs] = isnull(sum([50-59yrs]), 0)
		,[60-69yrs] = isnull(sum([60-69yrs]), 0)
		,[70+]		= isnull(sum([70+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'F'
	and Result = 'N'

	insert @Display(Gender,Indicators,[0-28days],[1-11month],[1-4yrs],[5-9yrs],[10-14yrs],[15-17yrs],[18-19yrs],[20-34yrs],[35-49yrs],[50-59yrs],[60-69yrs],[70+],[Total])
	select
		 Gender		= 'FEMALE'
		,Indicators = 'POSITIVE'
		,[0-28days]	= isnull(sum([0-28days]), 0)
		,[1-11month]	= isnull(sum([1-11month]), 0)
		,[1-4yrs]	= isnull(sum([1-4yrs]), 0)
		,[5-9yrs] = isnull(sum([5-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-17yrs] = isnull(sum([15-17yrs]), 0)
		,[18-19yrs] = isnull(sum([18-19yrs]), 0)
		,[20-34yrs] = isnull(sum([20-34yrs]), 0)
		,[35-49yrs] = isnull(sum([35-49yrs]), 0)
		,[50-59yrs] = isnull(sum([50-59yrs]), 0)
		,[60-69yrs] = isnull(sum([60-69yrs]), 0)
		,[70+]		= isnull(sum([70+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'F'
	and Result = 'P'

	insert @Display(Gender,Indicators,[0-28days],[1-11month],[1-4yrs],[5-9yrs],[10-14yrs],[15-17yrs],[18-19yrs],[20-34yrs],[35-49yrs],[50-59yrs],[60-69yrs],[70+],[Total])
	select
		 Gender		= 'MALE'
		,Indicators = 'NEGATIVE'
		,[0-28days]	= isnull(sum([0-28days]), 0)
		,[1-11month]	= isnull(sum([1-11month]), 0)
		,[1-4yrs]	= isnull(sum([1-4yrs]), 0)
		,[5-9yrs] = isnull(sum([5-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-17yrs] = isnull(sum([15-17yrs]), 0)
		,[18-19yrs] = isnull(sum([18-19yrs]), 0)
		,[20-34yrs] = isnull(sum([20-34yrs]), 0)
		,[35-49yrs] = isnull(sum([35-49yrs]), 0)
		,[50-59yrs] = isnull(sum([50-59yrs]), 0)
		,[60-69yrs] = isnull(sum([60-69yrs]), 0)
		,[70+]		= isnull(sum([70+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'M'
	and Result = 'N'

	insert @Display(Gender,Indicators,[0-28days],[1-11month],[1-4yrs],[5-9yrs],[10-14yrs],[15-17yrs],[18-19yrs],[20-34yrs],[35-49yrs],[50-59yrs],[60-69yrs],[70+],[Total])
	select
		 Gender		= 'MALE'
		,Indicators = 'POSITIVE'
		,[0-28days]	= isnull(sum([0-28days]), 0)
		,[1-11month]	= isnull(sum([1-11month]), 0)
		,[1-4yrs]	= isnull(sum([1-4yrs]), 0)
		,[5-9yrs] = isnull(sum([5-9yrs]), 0)
		,[10-14yrs] = isnull(sum([10-14yrs]), 0)
		,[15-17yrs] = isnull(sum([15-17yrs]), 0)
		,[18-19yrs] = isnull(sum([18-19yrs]), 0)
		,[20-34yrs] = isnull(sum([20-34yrs]), 0)
		,[35-49yrs] = isnull(sum([35-49yrs]), 0)
		,[50-59yrs] = isnull(sum([50-59yrs]), 0)
		,[60-69yrs] = isnull(sum([60-69yrs]), 0)
		,[70+]		= isnull(sum([70+]), 0)
		,[Total]	= (count(1))
	from @data
	where Gender = 'M'
	and Result = 'P'

	select * from @Display

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Report_LabMonthlyReturnResults =====

create proc sp_Report_LabMonthlyReturnResults
(@begin_date date, @end_date date)
as
begin
	declare 
		 @BeginDate date = @begin_date
		,@EndDate   date = @end_date

	declare @ServiceGroups Table
	(
		 ServiceID		int not null primary key
		,GroupID		tinyint not null
		,TestName		varchar(200) not null
		,HasResult		bit		not null default(0)
	)

	declare @data Table
	(
		 EnumValue	bigint not null primary key
		,AttendanceID bigint not null
		,GroupID	tinyint not null default(0)
		,ServiceID	int		not null
		,TestName	varchar(3000) not null
		,Result		char(1) not null default('')
	)

	declare @Display Table
	(
		 ID			tinyint  primary key
		,TestName	nvarchar(200) not null unique
		,Negative	int not null default(0)
		,Positive	int not null default(0)
		,Total		int not null default(0)
	)

	insert @ServiceGroups(GroupID,TestName,ServiceID,HasResult) values
		 (1, 'HBsAG',732,1)
		,(2, 'HCsAG',1343,1)
		,(3, 'VDRL',743,1)
		,(3, 'VDRL',1412,1)
		,(3, 'VDRL',5682,1)
		,(4, 'HIV',1354,1)
		,(4, 'HIV',605,1)
		,(5, 'B/F (RDT)',1359,1)
		,(6, 'URINE SUGAR',1353,1)
		,(7, 'URINE PROTEIN',741,1)
		,(8, 'HGB',731,0)
		,(9, 'BLOOD GROUPING',638,0)
		,(9, 'BLOOD GROUPING',707,0)
		,(10, 'GROUPING/XMATCH',708,0)
		,(10, 'GROUPING/XMATCH',1342,0)
		,(11, 'FBC',730,0)
		,(12, 'ESR',745,0)
		,(13, 'URINE R/E',740,0)
		,(13, 'URINE R/E',742,0)
		,(14, 'STOOL R/E',5669,0)
		,(15, 'FBS',729,0)
		,(16, 'G6PD',747,0)
		,(17, 'RBS',746,0)
		,(18, 'WIDAL',728,0)


	insert @data(EnumValue,AttendanceID,GroupID,ServiceID,TestName) 
	select 
		 EnumValue	= a.Attendance_Service_ID
		,AttendanceID = a.Attendance_ID
		,GroupID = g.GroupID
		,ServiceID = g.ServiceID
		,TestName = g.TestName
	from Attendance_Service a, @ServiceGroups g
	where a.Service_ID = g.ServiceID
	and a.Service_Dt between @BeginDate and @EndDate
	and g.HasResult = 1

	update @data 
		set Result = 'P'
	where EnumValue in
	(select  
		d.EnumValue
	from @data d, attendance_service_results r
	where d.EnumValue = r.attendance_service_id
	and r.result in ('Positive','+Ve','+','REACTIVE','TRACE')
	and d.Result = '')

	update @data 
		set Result = 'P'
	where EnumValue in
	(select  
		d.EnumValue
	from @data d, attendance_service_results r
	where d.EnumValue = r.attendance_service_id
	and r.result like '%POS%'
	and d.Result = '')

	update @data 
		set Result = 'P'
	where EnumValue in
	(select  
		d.EnumValue
	from @data d, attendance_service_results r
	where d.EnumValue = r.attendance_service_id
	and r.result like 'REACT%'
	and d.Result = '')

	update @data set Result = 'N' where Result = ''

		
	insert @Display(ID,TestName)
	select distinct
		GroupID,TestName
	from @ServiceGroups
	where HasResult = 1
	order by GroupID

	update @Display set
		 Negative = (select count(1) from @data d where d.Result = 'N' and d.GroupID = p.ID)
		,Positive = (select count(1) from @data d where d.Result = 'P' and d.GroupID = p.ID )
		,Total = (select count(1) from @data d where d.GroupID = p.ID)
	from @Display p

	insert @Display(ID,TestName,Negative,Positive,Total)
	select
		 ID			= 100
		,TestName	= 'GRAND TOTALS'
		,Negative	= sum(Negative)
		,Positive	= sum(Positive)
		,Total		= sum(Total)
	from @Display

	select * from @Display
end 

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Report_LabMonthlyReturnTotals =====
CREATE proc sp_Report_LabMonthlyReturnTotals
(@begin_date date, @end_date date)
as
begin
	declare 
		 @BeginDate date = @begin_date
		,@EndDate   date = @end_date

	declare @ServiceGroups Table
	(
		 ServiceID		int not null primary key
		,GroupID		tinyint not null
		,TestName		varchar(200) not null
		,HasResult		bit		not null default(0)
	)

	declare @data Table
	(
		 EnumValue	bigint not null primary key
		,AttendanceID bigint not null
		,GroupID	tinyint not null default(0)
		,ServiceID	int		not null
		,TestName	varchar(3000) not null
		,Result		char(1) not null default('')
	)

	declare @Display Table
	(
		 ID			tinyint  primary key
		,TestName	nvarchar(200) not null unique
		,ClientsVol	int not null default(0)
	)

	insert @ServiceGroups(GroupID,TestName,ServiceID,HasResult) values
		 (1, 'HBsAG',732,1)
		,(2, 'HCsAG',1343,1)
		,(3, 'VDRL',743,1)
		,(3, 'VDRL',1412,1)
		,(3, 'VDRL',5682,1)
		,(4, 'HIV',1354,1)
		,(4, 'HIV',605,1)
		,(5, 'B/F (RDT)',1359,1)
		,(6, 'URINE SUGAR',1353,1)
		,(7, 'URINE PROTEIN',741,1)
		,(8, 'HGB',731,0)
		,(9, 'BLOOD GROUPING',638,0)
		,(9, 'BLOOD GROUPING',707,0)
		,(10, 'GROUPING/XMATCH',708,0)
		,(10, 'GROUPING/XMATCH',1342,0)
		,(11, 'FBC',730,0)
		,(12, 'ESR',745,0)
		,(13, 'URINE R/E',740,0)
		,(13, 'URINE R/E',742,0)
		,(14, 'STOOL R/E',5669,0)
		,(15, 'FBS',729,0)
		,(16, 'G6PD',747,0)
		,(17, 'RBS',746,0)
		,(18, 'WIDAL',728,0)
		
		,(19, 'SEMEN ANALYSIS',680,0)
		,(19, 'SEMEN ANALYSIS',682,0)
		,(20, 'LFT',615,0)
		,(20, 'LFT',1436,0)
		,(21, 'LIPID PROFILE',748,0)
		,(22, 'RFT',1350,0)
		,(23, 'UPT',738,0)
		,(24, 'BHCG',665,0)
		
		,(25, 'PSA',661,0)
		,(25, 'PSA',668,0)
		,(25, 'PSA',1154,0)
		,(25, 'PSA',1454,0)
		,(26, 'AFB',671,0)
		,(27, 'HVS',734,0)
		,(27, 'HVS',735,0)
		
		,(28, 'HIV CONFIRMATION',5784,0)
		,(29, 'HEP B PROFILE',733,0)
		,(30, 'HB ELECTROPHORESIS',612,0)
		,(31, 'SICKLING TEST',706,0)
		,(32, 'H-PYLORI (FECES)',5852,0)
		,(33, 'H-PYLORI (BLOOD)',1430,0)
		,(34, 'BOOKING LABS',5773,0)
		
	insert @data(EnumValue,AttendanceID,GroupID,ServiceID,TestName) 
	select 
		 EnumValue	= a.Attendance_Service_ID
		,AttendanceID = a.Attendance_ID
		,GroupID = g.GroupID
		,ServiceID = g.ServiceID
		,TestName = g.TestName
	from Attendance_Service a, @ServiceGroups g
	where a.Service_ID = g.ServiceID
	and a.Service_Dt between @BeginDate and @EndDate
	and g.HasResult = 0
			
	insert @Display(ID,TestName)
	select distinct
		GroupID,TestName
	from @ServiceGroups
	where HasResult = 0
	order by GroupID

	update @Display set
		 ClientsVol = (select count(1) from @data d where d.GroupID = p.ID)
	from @Display p

	insert @Display(ID,TestName,ClientsVol)
	select
		 ID			= 100
		,TestName	= 'GRAND TOTAL'
		,Total		= sum(ClientsVol)
	from @Display

	select * from @Display
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_morbidity =====

create proc sp_report_morbidity
(@begin_date date, @end_date date)
as
begin

	declare @data 
	table(id bigint not null primary key
	,diagnosis varchar(300) not null
	,AgeDay	bigint not null
	,AgeMon bigint not null
	,AgeYrs	bigint not null
	,Gender	char(1) not null
	,Dob	date	not null
	,DiagDt	date	not null)

	declare @display 
	table(id bigint not null primary key
		,[Diagnosis] varchar(300) not null
		,[M0-28Day]  int not null
		,[M1-11Mon]  int not null
		,[M1-4Yrs]	 int not null
		,[M5-9Yrs]   int not null
		,[M10-14Yrs]  int not null
		,[M15-17Yrs]  int not null
		,[M18-19Yrs]  int not null
		,[M20-34Yrs]  int not null
		,[M35-49Yrs]  int not null
		,[M50-59Yrs]  int not null
		,[M60-69Yrs]  int not null
		,[M70+Yrs]  int not null
		,[Males]	int not null
		,[F0-28Day]  int not null
		,[F1-11Fon]  int not null
		,[F1-4Yrs]  int not null
		,[F5-9Yrs]  int not null
		,[F10-14Yrs]  int not null
		,[F15-17Yrs]  int not null
		,[F18-19Yrs]  int not null
		,[F20-34Yrs]  int not null
		,[F35-49Yrs]  int not null
		,[F50-59Yrs]  int not null
		,[F60-69Yrs]  int not null
		,[F70+Yrs]  int not null
		,[Females]  int not null
		,[Total]  int not null)


	insert into @data
	select
		 Id = ad.id 
		,Diagnosis = d.Name
		,AgeDay = datediff(day,p.Birth_Dt, ad.Diagnosis_Dt)
		,AgeMon = datediff(month,p.Birth_Dt, ad.Diagnosis_Dt)
		,AgeYrs = datediff(year,p.Birth_Dt, ad.Diagnosis_Dt)
		,Gender	= p.Gender_ID
		,Dob	= p.Birth_Dt
		,DiagDt = ad.Diagnosis_Dt
	from Attendance_Diagnosis ad, Diagnosis_List d, Attendance a, patients p
	where ad.Diagnosis_ID = d.Diagnosis_ID
	and ad.Attendance_ID =  a.Attendance_ID
	and a.Patient_ID = p.Patient_ID
	and ad.Diagnosis_Dt between @begin_date and @end_date

	insert into @display
	select
		 Id = d.id
		,Diagnosis = d.diagnosis
		,[M0-28Day] = (case when ((d.Gender = 'M') and (AgeDay < 29)) then 1 else 0 end)
		,[M1-11Mon] = (case when ((d.Gender = 'M') and (AgeMon between 1 and 11)) then 1 else 0 end)
		,[M1-4Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 1 and 4)) then 1 else 0 end)
		,[M5-9Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 5 and 9)) then 1 else 0 end)
		,[M10-14Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 10 and 14)) then 1 else 0 end)
		,[M15-17Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 15 and 17)) then 1 else 0 end)
		,[M18-19Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 18 and 19)) then 1 else 0 end)
		,[M20-34Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 20 and 34)) then 1 else 0 end)
		,[M35-49Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 35 and 49)) then 1 else 0 end)
		,[M50-59Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 50 and 59)) then 1 else 0 end)
		,[M60-69Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 60 and 69)) then 1 else 0 end)
		,[M70+Yrs] = (case when ((d.Gender = 'M') and (AgeYrs > 69)) then 1 else 0 end)
		,[Males] = (case when d.Gender = 'M'  then 1 else 0 end)
		,[F0-28Day] = (case when ((d.Gender = 'F') and (AgeDay < 29)) then 1 else 0 end)
		,[F1-11Fon] = (case when ((d.Gender = 'F') and (AgeMon between 1 and 11)) then 1 else 0 end)
		,[F1-4Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 1 and 4)) then 1 else 0 end)
		,[F5-9Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 5 and 9)) then 1 else 0 end)
		,[F10-14Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 10 and 14)) then 1 else 0 end)
		,[F15-17Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 15 and 17)) then 1 else 0 end)
		,[F18-19Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 18 and 19)) then 1 else 0 end)
		,[F20-34Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 20 and 34)) then 1 else 0 end)
		,[F35-49Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 35 and 49)) then 1 else 0 end)
		,[F50-59Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 50 and 59)) then 1 else 0 end)
		,[F60-69Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 60 and 69)) then 1 else 0 end)
		,[F70+Yrs] = (case when ((d.Gender = 'F') and (AgeYrs > 69)) then 1 else 0 end)
		,[Females] = (case when d.Gender = 'F'  then 1 else 0 end)
		,[Total] = (case when d.Gender in ('M','F')  then 1 else 0 end)
	from @data d

	select
		 Diagnosis = Diagnosis
		,[M0-28Day] = sum([M0-28Day])
		,[M1-11Mon] = sum([M1-11Mon])
		,[M1-4Yrs] = sum([M1-4Yrs])
		,[M5-9Yrs] = sum([M5-9Yrs])
		,[M10-14Yrs] = sum([M10-14Yrs])
		,[M15-17Yrs] = sum([M15-17Yrs])
		,[M18-19Yrs] = sum([M18-19Yrs])
		,[M20-34Yrs] = sum([M20-34Yrs])
		,[M35-49Yrs] = sum([M35-49Yrs])
		,[M50-59Yrs] = sum([M50-59Yrs])
		,[M60-69Yrs] = sum([M60-69Yrs])
		,[M70+Yrs] = sum([M70+Yrs])
		,[Males] = sum([Males])
		,[F0-28Day] = sum([F0-28Day])
		,[F1-11Fon] = sum([F1-11Fon])
		,[F1-4Yrs] = sum([F1-4Yrs])
		,[F5-9Yrs] = sum([F5-9Yrs])
		,[F10-14Yrs] = sum([F10-14Yrs])
		,[F15-17Yrs] = sum([F15-17Yrs])
		,[F18-19Yrs] = sum([F18-19Yrs])
		,[F20-34Yrs] = sum([F20-34Yrs])
		,[F35-49Yrs] = sum([F35-49Yrs])
		,[F50-59Yrs] = sum([F50-59Yrs])
		,[F60-69Yrs] = sum([F60-69Yrs])
		,[F70+Yrs] = sum([F70+Yrs])
		,[Females] = sum([Females])
		,[Total] = sum([Total])
	from @display
	group by Diagnosis
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_morbidity2 =====
create proc sp_report_morbidity2
(@begin_date date, @end_date date)
as
begin

	declare @data 
	table(
			 EnumValue	bigint identity primary key
			,MobidityID int		not null
			,AgeDay		bigint	not null
			,AgeMon		bigint	not null
			,AgeYrs		bigint	not null
			,Gender		char(1) not null
			,Dob		date	not null
			,DiagDt		date	not null
		)

	declare @display 
	table(
		 EnumValue   bigint not null primary key
		,MobidityID	 int not null
		,[M0-28Day]  int not null
		,[M1-11Mon]  int not null
		,[M1-4Yrs]	 int not null
		,[M5-9Yrs]   int not null
		,[M10-14Yrs]  int not null
		,[M15-17Yrs]  int not null
		,[M18-19Yrs]  int not null
		,[M20-34Yrs]  int not null
		,[M35-49Yrs]  int not null
		,[M50-59Yrs]  int not null
		,[M60-69Yrs]  int not null
		,[M70+Yrs]  int not null
		,[Males]	int not null
		,[F0-28Day]  int not null
		,[F1-11Fon]  int not null
		,[F1-4Yrs]  int not null
		,[F5-9Yrs]  int not null
		,[F10-14Yrs]  int not null
		,[F15-17Yrs]  int not null
		,[F18-19Yrs]  int not null
		,[F20-34Yrs]  int not null
		,[F35-49Yrs]  int not null
		,[F50-59Yrs]  int not null
		,[F60-69Yrs]  int not null
		,[F70+Yrs]  int not null
		,[Females]  int not null
		,[Total]  int not null)


	declare @SumDisplay 
	table(
		 MobidityID	 int not null primary key
		,[M0-28Day]  int not null
		,[M1-11Mon]  int not null
		,[M1-4Yrs]	 int not null
		,[M5-9Yrs]   int not null
		,[M10-14Yrs]  int not null
		,[M15-17Yrs]  int not null
		,[M18-19Yrs]  int not null
		,[M20-34Yrs]  int not null
		,[M35-49Yrs]  int not null
		,[M50-59Yrs]  int not null
		,[M60-69Yrs]  int not null
		,[M70+Yrs]  int not null
		,[Males]	int not null
		,[F0-28Day]  int not null
		,[F1-11Fon]  int not null
		,[F1-4Yrs]  int not null
		,[F5-9Yrs]  int not null
		,[F10-14Yrs]  int not null
		,[F15-17Yrs]  int not null
		,[F18-19Yrs]  int not null
		,[F20-34Yrs]  int not null
		,[F35-49Yrs]  int not null
		,[F50-59Yrs]  int not null
		,[F60-69Yrs]  int not null
		,[F70+Yrs]  int not null
		,[Females]  int not null
		,[Total]  int not null)

	insert into @data
	select
		 MobidityId = md.MobidityID 
		,AgeDay = datediff(day,p.Birth_Dt, ad.Diagnosis_Dt)
		,AgeMon = datediff(month,p.Birth_Dt, ad.Diagnosis_Dt)
		,AgeYrs = datediff(year,p.Birth_Dt, ad.Diagnosis_Dt)
		,Gender	= p.Gender_ID
		,Dob	= p.Birth_Dt
		,DiagDt = ad.Diagnosis_Dt
	from Attendance_Diagnosis ad
	,Attendance a
	,patients p
	,MobidityDiagnosisTable md
	where ad.Diagnosis_ID = md.DiagnosisID
	and ad.Attendance_ID =  a.Attendance_ID
	and a.Patient_ID = p.Patient_ID
	and ad.Diagnosis_Dt between @begin_date and @end_date

	insert into @display
	select
		 EnumValue	= d.EnumValue
		,MobidityID = d.MobidityID
		,[M0-28Day] = (case when ((d.Gender = 'M') and (AgeDay < 29)) then 1 else 0 end)
		,[M1-11Mon] = (case when ((d.Gender = 'M') and (AgeMon between 1 and 11)) then 1 else 0 end)
		,[M1-4Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 1 and 4)) then 1 else 0 end)
		,[M5-9Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 5 and 9)) then 1 else 0 end)
		,[M10-14Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 10 and 14)) then 1 else 0 end)
		,[M15-17Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 15 and 17)) then 1 else 0 end)
		,[M18-19Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 18 and 19)) then 1 else 0 end)
		,[M20-34Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 20 and 34)) then 1 else 0 end)
		,[M35-49Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 35 and 49)) then 1 else 0 end)
		,[M50-59Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 50 and 59)) then 1 else 0 end)
		,[M60-69Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 60 and 69)) then 1 else 0 end)
		,[M70+Yrs] = (case when ((d.Gender = 'M') and (AgeYrs > 69)) then 1 else 0 end)
		,[Males] = (case when d.Gender = 'M'  then 1 else 0 end)
		,[F0-28Day] = (case when ((d.Gender = 'F') and (AgeDay < 29)) then 1 else 0 end)
		,[F1-11Fon] = (case when ((d.Gender = 'F') and (AgeMon between 1 and 11)) then 1 else 0 end)
		,[F1-4Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 1 and 4)) then 1 else 0 end)
		,[F5-9Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 5 and 9)) then 1 else 0 end)
		,[F10-14Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 10 and 14)) then 1 else 0 end)
		,[F15-17Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 15 and 17)) then 1 else 0 end)
		,[F18-19Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 18 and 19)) then 1 else 0 end)
		,[F20-34Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 20 and 34)) then 1 else 0 end)
		,[F35-49Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 35 and 49)) then 1 else 0 end)
		,[F50-59Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 50 and 59)) then 1 else 0 end)
		,[F60-69Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 60 and 69)) then 1 else 0 end)
		,[F70+Yrs] = (case when ((d.Gender = 'F') and (AgeYrs > 69)) then 1 else 0 end)
		,[Females] = (case when d.Gender = 'F'  then 1 else 0 end)
		,[Total] = (case when d.Gender in ('M','F')  then 1 else 0 end)
	from @data d

	insert into @SumDisplay
	select
		 MobidityID = MobidityID
		,[M0-28Day] = sum([M0-28Day])
		,[M1-11Mon] = sum([M1-11Mon])
		,[M1-4Yrs] = sum([M1-4Yrs])
		,[M5-9Yrs] = sum([M5-9Yrs])
		,[M10-14Yrs] = sum([M10-14Yrs])
		,[M15-17Yrs] = sum([M15-17Yrs])
		,[M18-19Yrs] = sum([M18-19Yrs])
		,[M20-34Yrs] = sum([M20-34Yrs])
		,[M35-49Yrs] = sum([M35-49Yrs])
		,[M50-59Yrs] = sum([M50-59Yrs])
		,[M60-69Yrs] = sum([M60-69Yrs])
		,[M70+Yrs] = sum([M70+Yrs])
		,[Males] = sum([Males])
		,[F0-28Day] = sum([F0-28Day])
		,[F1-11Fon] = sum([F1-11Fon])
		,[F1-4Yrs] = sum([F1-4Yrs])
		,[F5-9Yrs] = sum([F5-9Yrs])
		,[F10-14Yrs] = sum([F10-14Yrs])
		,[F15-17Yrs] = sum([F15-17Yrs])
		,[F18-19Yrs] = sum([F18-19Yrs])
		,[F20-34Yrs] = sum([F20-34Yrs])
		,[F35-49Yrs] = sum([F35-49Yrs])
		,[F50-59Yrs] = sum([F50-59Yrs])
		,[F60-69Yrs] = sum([F60-69Yrs])
		,[F70+Yrs] = sum([F70+Yrs])
		,[Females] = sum([Females])
		,[Total] = sum([Total])
	from @display
	group by MobidityID
	
	select
		 [No] = m.[No]
		,Description = m.Description
		,[M0-28Day] = d.[M0-28Day]
		,[M1-11Mon] = d.[M1-11Mon]
		,[M1-4Yrs] = d.[M1-4Yrs]
		,[M5-9Yrs] = d.[M5-9Yrs]
		,[M10-14Yrs] = d.[M10-14Yrs]
		,[M15-17Yrs] = d.[M15-17Yrs]
		,[M18-19Yrs] = d.[M18-19Yrs]
		,[M20-34Yrs] = d.[M20-34Yrs]
		,[M35-49Yrs] = d.[M35-49Yrs]
		,[M50-59Yrs] = d.[M50-59Yrs]
		,[M60-69Yrs] = d.[M60-69Yrs]
		,[M70+Yrs] = d.[M70+Yrs]
		,[Males] = d.[Males]
		,[F0-28Day] = d.[F0-28Day]
		,[F1-11Fon] = d.[F1-11Fon]
		,[F1-4Yrs] = d.[F1-4Yrs]
		,[F5-9Yrs] = d.[F5-9Yrs]
		,[F10-14Yrs] = d.[F10-14Yrs]
		,[F15-17Yrs] = d.[F15-17Yrs]
		,[F18-19Yrs] = d.[F18-19Yrs]
		,[F20-34Yrs] = d.[F20-34Yrs]
		,[F35-49Yrs] = d.[F35-49Yrs]
		,[F50-59Yrs] = d.[F50-59Yrs]
		,[F60-69Yrs] = d.[F60-69Yrs]
		,[F70+Yrs] = d.[F70+Yrs]
		,[Females] = d.[Females]
		,[Total] = d.[Total]
	from MobidityTable m, @SumDisplay d
	where m.ID *= d.MobidityID
	order by m.ID asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_morbidity3 =====

create proc [dbo].[sp_report_morbidity3]
(@begin_date date, @end_date date)
as
begin

	declare @data 
	table(
			 EnumValue	bigint identity primary key
			,MobidityID int		not null
			,AgeDay		bigint	not null
			,AgeMon		bigint	not null
			,AgeYrs		bigint	not null
			,Gender		char(1) not null
			,Dob		date	not null
			,DiagDt		date	not null
		)

	declare @display 
	table(
		 EnumValue   bigint not null primary key
		,MobidityID	 int not null
		,[M0-28Day]  int not null
		,[M1-11Mon]  int not null
		,[M1-4Yrs]	 int not null
		,[M5-9Yrs]   int not null
		,[M10-14Yrs]  int not null
		,[M15-17Yrs]  int not null
		,[M18-19Yrs]  int not null
		,[M20-34Yrs]  int not null
		,[M35-49Yrs]  int not null
		,[M50-59Yrs]  int not null
		,[M60-69Yrs]  int not null
		,[M70+Yrs]  int not null
		,[Males]	int not null
		,[F0-28Day]  int not null
		,[F1-11Fon]  int not null
		,[F1-4Yrs]  int not null
		,[F5-9Yrs]  int not null
		,[F10-14Yrs]  int not null
		,[F15-17Yrs]  int not null
		,[F18-19Yrs]  int not null
		,[F20-34Yrs]  int not null
		,[F35-49Yrs]  int not null
		,[F50-59Yrs]  int not null
		,[F60-69Yrs]  int not null
		,[F70+Yrs]  int not null
		,[Females]  int not null
		,[Total]  int not null)


	declare @SumDisplay 
	table(
		 MobidityID	 int not null primary key
		,[M0-28Day]  int not null
		,[M1-11Mon]  int not null
		,[M1-4Yrs]	 int not null
		,[M5-9Yrs]   int not null
		,[M10-14Yrs]  int not null
		,[M15-17Yrs]  int not null
		,[M18-19Yrs]  int not null
		,[M20-34Yrs]  int not null
		,[M35-49Yrs]  int not null
		,[M50-59Yrs]  int not null
		,[M60-69Yrs]  int not null
		,[M70+Yrs]  int not null
		,[Males]	int not null
		,[F0-28Day]  int not null
		,[F1-11Fon]  int not null
		,[F1-4Yrs]  int not null
		,[F5-9Yrs]  int not null
		,[F10-14Yrs]  int not null
		,[F15-17Yrs]  int not null
		,[F18-19Yrs]  int not null
		,[F20-34Yrs]  int not null
		,[F35-49Yrs]  int not null
		,[F50-59Yrs]  int not null
		,[F60-69Yrs]  int not null
		,[F70+Yrs]  int not null
		,[Females]  int not null
		,[Total]  int not null)

	insert into @data
	select
		 MobidityId = md.MobidityID 
		,AgeDay = datediff(day,p.Birth_Dt, ad.Diagnosis_Dt)
		,AgeMon = datediff(month,p.Birth_Dt, ad.Diagnosis_Dt)
		,AgeYrs = datediff(year,p.Birth_Dt, ad.Diagnosis_Dt)
		,Gender	= p.Gender_ID
		,Dob	= p.Birth_Dt
		,DiagDt = ad.Diagnosis_Dt
	from Attendance_Diagnosis ad
	,Attendance a
	,patients p
	,MobidityDiagnosisTable md
	where ad.Diagnosis_ID = md.DiagnosisID
	and ad.Attendance_ID =  a.Attendance_ID
	and a.Patient_ID = p.Patient_ID
	and ad.Diagnosis_Dt between @begin_date and @end_date

	insert into @display
	select
		 EnumValue	= d.EnumValue
		,MobidityID = d.MobidityID
		,[M0-28Day] = (case when ((d.Gender = 'M') and (AgeDay < 29)) then 1 else 0 end)
		,[M1-11Mon] = (case when ((d.Gender = 'M') and (AgeMon between 1 and 11)) then 1 else 0 end)
		,[M1-4Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 1 and 4)) then 1 else 0 end)
		,[M5-9Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 5 and 9)) then 1 else 0 end)
		,[M10-14Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 10 and 14)) then 1 else 0 end)
		,[M15-17Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 15 and 17)) then 1 else 0 end)
		,[M18-19Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 18 and 19)) then 1 else 0 end)
		,[M20-34Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 20 and 34)) then 1 else 0 end)
		,[M35-49Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 35 and 49)) then 1 else 0 end)
		,[M50-59Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 50 and 59)) then 1 else 0 end)
		,[M60-69Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 60 and 69)) then 1 else 0 end)
		,[M70+Yrs] = (case when ((d.Gender = 'M') and (AgeYrs > 69)) then 1 else 0 end)
		,[Males] = (case when d.Gender = 'M'  then 1 else 0 end)
		,[F0-28Day] = (case when ((d.Gender = 'F') and (AgeDay < 29)) then 1 else 0 end)
		,[F1-11Fon] = (case when ((d.Gender = 'F') and (AgeMon between 1 and 11)) then 1 else 0 end)
		,[F1-4Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 1 and 4)) then 1 else 0 end)
		,[F5-9Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 5 and 9)) then 1 else 0 end)
		,[F10-14Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 10 and 14)) then 1 else 0 end)
		,[F15-17Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 15 and 17)) then 1 else 0 end)
		,[F18-19Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 18 and 19)) then 1 else 0 end)
		,[F20-34Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 20 and 34)) then 1 else 0 end)
		,[F35-49Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 35 and 49)) then 1 else 0 end)
		,[F50-59Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 50 and 59)) then 1 else 0 end)
		,[F60-69Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 60 and 69)) then 1 else 0 end)
		,[F70+Yrs] = (case when ((d.Gender = 'F') and (AgeYrs > 69)) then 1 else 0 end)
		,[Females] = (case when d.Gender = 'F'  then 1 else 0 end)
		,[Total] = (case when d.Gender in ('M','F')  then 1 else 0 end)
	from @data d

	insert into @SumDisplay
	select
		 MobidityID = MobidityID
		,[M0-28Day] = sum([M0-28Day])
		,[M1-11Mon] = sum([M1-11Mon])
		,[M1-4Yrs] = sum([M1-4Yrs])
		,[M5-9Yrs] = sum([M5-9Yrs])
		,[M10-14Yrs] = sum([M10-14Yrs])
		,[M15-17Yrs] = sum([M15-17Yrs])
		,[M18-19Yrs] = sum([M18-19Yrs])
		,[M20-34Yrs] = sum([M20-34Yrs])
		,[M35-49Yrs] = sum([M35-49Yrs])
		,[M50-59Yrs] = sum([M50-59Yrs])
		,[M60-69Yrs] = sum([M60-69Yrs])
		,[M70+Yrs] = sum([M70+Yrs])
		,[Males] = sum([Males])
		,[F0-28Day] = sum([F0-28Day])
		,[F1-11Fon] = sum([F1-11Fon])
		,[F1-4Yrs] = sum([F1-4Yrs])
		,[F5-9Yrs] = sum([F5-9Yrs])
		,[F10-14Yrs] = sum([F10-14Yrs])
		,[F15-17Yrs] = sum([F15-17Yrs])
		,[F18-19Yrs] = sum([F18-19Yrs])
		,[F20-34Yrs] = sum([F20-34Yrs])
		,[F35-49Yrs] = sum([F35-49Yrs])
		,[F50-59Yrs] = sum([F50-59Yrs])
		,[F60-69Yrs] = sum([F60-69Yrs])
		,[F70+Yrs] = sum([F70+Yrs])
		,[Females] = sum([Females])
		,[Total] = sum([Total])
	from @display
	group by MobidityID
	
	select
		 [No] = m.[No]
		,Description = m.Description
		,[M0-28Day] = d.[M0-28Day]
		,[M1-11Mon] = d.[M1-11Mon]
		,[M1-4Yrs] = d.[M1-4Yrs]
		,[M5-9Yrs] = d.[M5-9Yrs]
		,[M10-14Yrs] = d.[M10-14Yrs]
		,[M15-17Yrs] = d.[M15-17Yrs]
		,[M18-19Yrs] = d.[M18-19Yrs]
		,[M20-34Yrs] = d.[M20-34Yrs]
		,[M35-49Yrs] = d.[M35-49Yrs]
		,[M50-59Yrs] = d.[M50-59Yrs]
		,[M60-69Yrs] = d.[M60-69Yrs]
		,[M70+Yrs] = d.[M70+Yrs]
		,[Males] = d.[Males]
		,[F0-28Day] = d.[F0-28Day]
		,[F1-11Fon] = d.[F1-11Fon]
		,[F1-4Yrs] = d.[F1-4Yrs]
		,[F5-9Yrs] = d.[F5-9Yrs]
		,[F10-14Yrs] = d.[F10-14Yrs]
		,[F15-17Yrs] = d.[F15-17Yrs]
		,[F18-19Yrs] = d.[F18-19Yrs]
		,[F20-34Yrs] = d.[F20-34Yrs]
		,[F35-49Yrs] = d.[F35-49Yrs]
		,[F50-59Yrs] = d.[F50-59Yrs]
		,[F60-69Yrs] = d.[F60-69Yrs]
		,[F70+Yrs] = d.[F70+Yrs]
		,[Females] = d.[Females]
		,[Total] = d.[Total]
	from MobidityTable m, @SumDisplay d
	where m.ID = d.MobidityID
	order by m.ID asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_morbidityIV =====

create proc sp_report_morbidityIV
(@begin_date date, @end_date date)
as
begin
	declare 
		 @Count			int = 1
		,@ID			int
		,@Description	nvarchar(500)
		,@StartOfYear	date = convert(date, dateadd(yy,datediff(yy,0,@begin_date),0))
		,@EndOfYear		date = convert(date,dateadd(year,datediff(year,0,@begin_date)+1,-1))

	declare @Category table(ID int primary key, description nvarchar(300))

	declare @Malaria Table
	(
		 ID				int identity  primary key
		,AttendanceID	bigint not null
		,MorbidityID	int not null
		,AgeDay			bigint  not null
		,AgeMon			bigint  not null
		,AgeYrs			bigint  not null
		,Gender			char(1) not null
		,New			char(1)	not null default('')
		,Rat			char(1)	not null default('')
		,Ref			char(1)	not null default('')
		,[0-28Day]		int not null default(0)
		,[1-11Mon]		int not null default(0)
		,[1-4Yrs]		int not null default(0)
		,[5-9Yrs]		int not null default(0)
		,[10-14Yrs]		int not null default(0)
		,[15-17Yrs]		int not null default(0)
		,[18-19Yrs]		int not null default(0)
		,[20-34Yrs]		int not null default(0)
		,[35-49Yrs]		int not null default(0)
		,[50-59Yrs]		int not null default(0)
		,[60-69Yrs]		int not null default(0)
		,[70+Yrs]		int not null default(0)
		,Done			bit not null default(0)
	)

	declare @Raw table
		(EnumValue		int identity primary key
		,AttendanceID	bigint	not null
		,DiagnosisID	bigint  not null
		,MorbidityID	int			null
		,AgeDay			bigint  not null
		,AgeMon			bigint  not null
		,AgeYrs			bigint  not null
		,Gender			char(1) not null
		,New			char(1)	not null default('')
		,Rat			char(1)	not null default('')
		,Ref			char(1)	not null default('')
		,[0-28Day]		int not null default(0)
		,[1-11Mon]		int not null default(0)
		,[1-4Yrs]		int not null default(0)
		,[5-9Yrs]		int not null default(0)
		,[10-14Yrs]		int not null default(0)
		,[15-17Yrs]		int not null default(0)
		,[18-19Yrs]		int not null default(0)
		,[20-34Yrs]		int not null default(0)
		,[35-49Yrs]		int not null default(0)
		,[50-59Yrs]		int not null default(0)
		,[60-69Yrs]		int not null default(0)
		,[70+Yrs]		int not null default(0)
		,Done			bit not null default(0))

	declare @Display table
		(Description	nvarchar(500) null
		,[M0-28Day]		int  null
		,[M1-11Mon]		int  null
		,[M1-4Yrs]		int  null
		,[M5-9Yrs]		int  null
		,[M10-14Yrs]	int  null
		,[M15-17Yrs]	int  null
		,[M18-19Yrs]	int  null
		,[M20-34Yrs]	int  null
		,[M35-49Yrs]	int  null
		,[M50-59Yrs]	int  null
		,[M60-69Yrs]	int  null
		,[M70+Yrs]		int  null
		,[Males]		int  not null default(0)
		,[F0-28Day]		int  null
		,[F1-11Mon]		int  null
		,[F1-4Yrs]		int  null
		,[F5-9Yrs]		int  null
		,[F10-14Yrs]	int  null
		,[F15-17Yrs]	int  null
		,[F18-19Yrs]	int  null
		,[F20-34Yrs]	int  null
		,[F35-49Yrs]	int  null
		,[F50-59Yrs]	int  null
		,[F60-69Yrs]	int  null
		,[F70+Yrs]		int  null
		,[Females]		int  not null default(0)
		,[Total]		int  not null default(0)
		,MorbidityID	int null
		,ID				int identity primary key)

	/* ALL Mobidity Raw Cases */
	insert @Raw
	select
		 AttendanceID = a.Attendance_ID
		,DiagnosisID = ad.id
		,MorbidityID = d.MorbidityID
		,AgeDay = datediff(day,p.Birth_Dt, ad.Diagnosis_Dt)
		,AgeMon = datediff(month,p.Birth_Dt, ad.Diagnosis_Dt)
		,AgeYrs = datediff(year,p.Birth_Dt, ad.Diagnosis_Dt)
		,Gender	= p.Gender_ID
		,New = (case when (select count(1) from attendance where Patient_ID = p.Patient_ID and Start_Dt between @StartOfYear and @EndOfYear) > 1 then 'N' else 'Y' end)
		,Old = (case when (select count(1) from attendance where Patient_ID = p.Patient_ID and Start_Dt between @StartOfYear and @EndOfYear) > 1 then 'Y' else 'N' end)
		,Ref = (case when a.Outcome_ID = 4 then 'Y' else 'N' end )
		,0,0,0,0,0,0,0,0,0,0,0,0,0
	from Attendance_Diagnosis ad
	,Diagnosis_List d
	,Attendance a
	,patients p
	where ad.Diagnosis_ID = d.Diagnosis_ID
	and ad.Attendance_ID =  a.Attendance_ID
	and a.Patient_ID = p.Patient_ID
	and ad.Diagnosis_Dt between @begin_date and @end_date


	-------,[0-28Day],[1-11Mon],[1-4Yrs],[5-9Yrs],[10-14Yrs],[15-17Yrs],[18-19Yrs],[20-34Yrs],[35-49Yrs],[50-59Yrs],[60-69Yrs],[70+Yrs]
	insert @Malaria(AttendanceID, MorbidityID,AgeDay,AgeMon,AgeYrs,Gender,New,Rat,Ref)
	select
		 AttendanceID = a.Attendance_ID
		,MorbidityID = case when a.Attendance_Type_ID in (6,7) then 14 else 10 end
		,AgeDay = datediff(day,p.Birth_Dt, a.Start_Dt)
		,AgeMon = datediff(month,p.Birth_Dt, a.Start_Dt)
		,AgeYrs = datediff(year,p.Birth_Dt, a.Start_Dt)
		,Gender	= p.Gender_ID
		,New = 'Y'
		,Old = 'N'
		,Ref = 'N'
	from attendance a
	,Patients p
	where a.Patient_ID = p.Patient_ID
	and a.Start_Dt between  @begin_date and @end_date
	and a.Attendance_ID in
	(select
		w.Attendance_ID
	from attendance w
	,Attendance_Service v
	,Service_List s
	,Service_Category c, Service_Groups g
	where w.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and g.Group_ID = 2
	and s.Code in ('INVE03D','INVE122')
	and w.Start_Dt between  @begin_date and @end_date
	)

	update @Malaria set [0-28Day] = 1, Done = 1 where AgeDay between 0 and 28 and Done = 0
	update @Malaria set [1-11Mon] = 1, Done = 1 where AgeMon between 1 and 11 and Done = 0
	update @Malaria set [1-4Yrs] = 1, Done = 1 where AgeYrs between 1 and 4 and Done = 0
	update @Malaria set [5-9Yrs] = 1, Done = 1 where AgeYrs between 5 and 9 and Done = 0
	update @Malaria set [10-14Yrs] = 1, Done = 1 where AgeYrs between 10 and 14 and Done = 0
	update @Malaria set [15-17Yrs] = 1, Done = 1 where AgeYrs between 15 and 17 and Done = 0
	update @Malaria set [18-19Yrs] = 1, Done = 1 where AgeYrs between 18 and 19 and Done = 0
	update @Malaria set [20-34Yrs] = 1, Done = 1 where AgeYrs between 20 and 34 and Done = 0
	update @Malaria set [35-49Yrs] = 1, Done = 1 where AgeYrs between 35 and 49 and Done = 0
	update @Malaria set [50-59Yrs] = 1, Done = 1 where AgeYrs between 50 and 59 and Done = 0
	update @Malaria set [60-69Yrs] = 1, Done = 1 where AgeYrs between 60 and 69 and Done = 0
	update @Malaria set [70+Yrs] = 1, Done = 1 where AgeYrs >=70 and Done = 0

	update @Raw set [0-28Day] = 1, Done = 1 where AgeDay between 0 and 28 and Done = 0
	update @Raw set [1-11Mon] = 1, Done = 1 where AgeMon between 1 and 11 and Done = 0
	update @Raw set [1-4Yrs] = 1, Done = 1 where AgeYrs between 1 and 4 and Done = 0
	update @Raw set [5-9Yrs] = 1, Done = 1 where AgeYrs between 5 and 9 and Done = 0
	update @Raw set [10-14Yrs] = 1, Done = 1 where AgeYrs between 10 and 14 and Done = 0
	update @Raw set [15-17Yrs] = 1, Done = 1 where AgeYrs between 15 and 17 and Done = 0
	update @Raw set [18-19Yrs] = 1, Done = 1 where AgeYrs between 18 and 19 and Done = 0
	update @Raw set [20-34Yrs] = 1, Done = 1 where AgeYrs between 20 and 34 and Done = 0
	update @Raw set [35-49Yrs] = 1, Done = 1 where AgeYrs between 35 and 49 and Done = 0
	update @Raw set [50-59Yrs] = 1, Done = 1 where AgeYrs between 50 and 59 and Done = 0
	update @Raw set [60-69Yrs] = 1, Done = 1 where AgeYrs between 60 and 69 and Done = 0
	update @Raw set [70+Yrs] = 1, Done = 1 where AgeYrs >=70 and Done = 0

	insert @Category(ID,description)
	select CategoryID, Description from GHSMorbidITYCategoryTable

	while @Count != 0
	begin
		select top 1
			@ID = ID, @Description = description
		from @Category order by ID

		insert @Display(Description) values (@Description)

		insert @Display(MorbidityID,Description)
		select MorbidityID,Description
		from GHSMorbidityHeaderTable where CategoryID = @ID
		order by 1 asc

		delete from @Category where ID = @ID

		select @Count = count(1) from @Category
	end

	/* ALL NEW CASES */
	update @Display set
		 [M0-28Day] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[0-28Day] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M1-11Mon] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[1-11Mon] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M1-4Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[1-4Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M5-9Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[5-9Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M10-14Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[10-14Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M15-17Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[15-17Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M18-19Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[18-19Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M20-34Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[20-34Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M35-49Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[35-49Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M50-59Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[50-59Yrs] != 0 and  r.New = 'Y' and r.Gender = 'M')
		,[M60-69Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[60-69Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M70+Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[70+Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[Males]	= (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.New = 'Y' and r.Gender = 'M')
		,[F0-28Day] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[0-28Day] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F1-11Mon] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[1-11Mon] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F1-4Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[1-4Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F5-9Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[5-9Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F10-14Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[10-14Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F15-17Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[15-17Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F18-19Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[18-19Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F20-34Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[20-34Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F35-49Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[35-49Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F50-59Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[50-59Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F60-69Yrs] = (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[60-69Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F70+Yrs] = (select  count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.[70+Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[Females]	= (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.New = 'Y' and r.Gender = 'F')
		,[Total]	= (select count(1) from @Raw r where r.MorbidityID = d.MorbidityID and r.New = 'Y')
	from @Display d
	where d.MorbidityID between 1 and 100
	
	/*TOTAL NEW CASES */
	update @Display set
		 [M0-28Day] = (select count(1) from @Raw r where r.[0-28Day] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M1-11Mon] = (select count(1) from @Raw r where r.[1-11Mon] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M1-4Yrs] = (select count(1) from @Raw r where r.[1-4Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M5-9Yrs] = (select count(1) from @Raw r where r.[5-9Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M10-14Yrs] = (select count(1) from @Raw r where r.[10-14Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M15-17Yrs] = (select count(1) from @Raw r where r.[15-17Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M18-19Yrs] = (select count(1) from @Raw r where r.[18-19Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M20-34Yrs] = (select count(1) from @Raw r where r.[20-34Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M35-49Yrs] = (select count(1) from @Raw r where r.[35-49Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M50-59Yrs] = (select count(1) from @Raw r where r.[50-59Yrs] != 0 and  r.New = 'Y' and r.Gender = 'M')
		,[M60-69Yrs] = (select count(1) from @Raw r where r.[60-69Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M70+Yrs] = (select count(1) from @Raw r where r.[70+Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[Males]	= (select count(1) from @Raw r where r.New = 'Y' and r.Gender = 'M')
		,[F0-28Day] = (select count(1) from @Raw r where r.[0-28Day] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F1-11Mon] = (select count(1) from @Raw r where r.[1-11Mon] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F1-4Yrs] = (select count(1) from @Raw r where r.[1-4Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F5-9Yrs] = (select count(1) from @Raw r where r.[5-9Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F10-14Yrs] = (select count(1) from @Raw r where r.[10-14Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F15-17Yrs] = (select count(1) from @Raw r where r.[15-17Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F18-19Yrs] = (select count(1) from @Raw r where r.[18-19Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F20-34Yrs] = (select count(1) from @Raw r where r.[20-34Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F35-49Yrs] = (select count(1) from @Raw r where r.[35-49Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F50-59Yrs] = (select count(1) from @Raw r where r.[50-59Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F60-69Yrs] = (select count(1) from @Raw r where r.[60-69Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F70+Yrs] = (select  count(1) from @Raw r where r.[70+Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[Females]	= (select count(1) from @Raw r where r.New = 'Y' and r.Gender = 'F')
		,[Total]	= (select count(1) from @Raw r where r.New = 'Y')
	from @Display d
	where d.MorbidityID = 96


	----REATTENDANCE
	update @Display set
		 [M0-28Day] = (select count(1) from @Raw r where r.[0-28Day] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M1-11Mon] = (select count(1) from @Raw r where r.[1-11Mon] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M1-4Yrs] = (select count(1) from @Raw r where r.[1-4Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M5-9Yrs] = (select count(1) from @Raw r where r.[5-9Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M10-14Yrs] = (select count(1) from @Raw r where r.[10-14Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M15-17Yrs] = (select count(1) from @Raw r where r.[15-17Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M18-19Yrs] = (select count(1) from @Raw r where r.[18-19Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M20-34Yrs] = (select count(1) from @Raw r where r.[20-34Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M35-49Yrs] = (select count(1) from @Raw r where r.[35-49Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M50-59Yrs] = (select count(1) from @Raw r where r.[50-59Yrs] != 0 and  r.Rat = 'Y' and r.Gender = 'M')
		,[M60-69Yrs] = (select count(1) from @Raw r where r.[60-69Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M70+Yrs] = (select count(1) from @Raw r where r.[70+Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[Males]	= (select count(1) from @Raw r where r.Rat = 'Y' and r.Gender = 'M')
		,[F0-28Day] = (select count(1) from @Raw r where r.[0-28Day] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F1-11Mon] = (select count(1) from @Raw r where r.[1-11Mon] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F1-4Yrs] = (select count(1) from @Raw r where r.[1-4Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F5-9Yrs] = (select count(1) from @Raw r where r.[5-9Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F10-14Yrs] = (select count(1) from @Raw r where r.[10-14Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F15-17Yrs] = (select count(1) from @Raw r where r.[15-17Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F18-19Yrs] = (select count(1) from @Raw r where r.[18-19Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F20-34Yrs] = (select count(1) from @Raw r where r.[20-34Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F35-49Yrs] = (select count(1) from @Raw r where r.[35-49Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F50-59Yrs] = (select count(1) from @Raw r where r.[50-59Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F60-69Yrs] = (select count(1) from @Raw r where r.[60-69Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F70+Yrs] = (select  count(1) from @Raw r where r.[70+Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[Females]	= (select count(1) from @Raw r where r.Rat = 'Y' and r.Gender = 'F')
		,[Total]	= (select count(1) from @Raw r where r.Rat = 'Y')
	from @Display d
	where d.MorbidityID = 97

	/* REFERALS */
	update @Display set
		 [M0-28Day] = (select count(1) from @Raw r where r.[0-28Day] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M1-11Mon] = (select count(1) from @Raw r where r.[1-11Mon] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M1-4Yrs] = (select count(1) from @Raw r where r.[1-4Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M5-9Yrs] = (select count(1) from @Raw r where r.[5-9Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M10-14Yrs] = (select count(1) from @Raw r where r.[10-14Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M15-17Yrs] = (select count(1) from @Raw r where r.[15-17Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M18-19Yrs] = (select count(1) from @Raw r where r.[18-19Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M20-34Yrs] = (select count(1) from @Raw r where r.[20-34Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M35-49Yrs] = (select count(1) from @Raw r where r.[35-49Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M50-59Yrs] = (select count(1) from @Raw r where r.[50-59Yrs] != 0 and  r.Ref = 'Y' and r.Gender = 'M')
		,[M60-69Yrs] = (select count(1) from @Raw r where r.[60-69Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M70+Yrs] = (select count(1) from @Raw r where r.[70+Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[Males]	= (select count(1) from @Raw r where r.Ref = 'Y' and r.Gender = 'M')
		,[F0-28Day] = (select count(1) from @Raw r where r.[0-28Day] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F1-11Mon] = (select count(1) from @Raw r where r.[1-11Mon] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F1-4Yrs] = (select count(1) from @Raw r where r.[1-4Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F5-9Yrs] = (select count(1) from @Raw r where r.[5-9Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F10-14Yrs] = (select count(1) from @Raw r where r.[10-14Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F15-17Yrs] = (select count(1) from @Raw r where r.[15-17Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F18-19Yrs] = (select count(1) from @Raw r where r.[18-19Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F20-34Yrs] = (select count(1) from @Raw r where r.[20-34Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F35-49Yrs] = (select count(1) from @Raw r where r.[35-49Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F50-59Yrs] = (select count(1) from @Raw r where r.[50-59Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F60-69Yrs] = (select count(1) from @Raw r where r.[60-69Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F70+Yrs] = (select  count(1) from @Raw r where r.[70+Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[Females]	= (select count(1) from @Raw r where r.Ref = 'Y' and r.Gender = 'F')
		,[Total]	= (select count(1) from @Raw r where r.Ref = 'Y')
	from @Display d
	where d.MorbidityID = 98

 ;with x as(
	select
		 MorbidityID
		,[M0-28Day] = sum(case when [0-28Day] != 0 and Gender = 'M' then 1 else 0 end)
		,[M1-11Mon] = sum(case when [1-11Mon] != 0 and Gender = 'M' then 1 else 0 end)
		,[M1-4Yrs] = sum(case when [1-4Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M5-9Yrs] = sum(case when [5-9Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M10-14Yrs] = sum(case when [10-14Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M15-17Yrs] = sum(case when [15-17Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M18-19Yrs] = sum(case when [18-19Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M20-34Yrs] = sum(case when [20-34Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M35-49Yrs] = sum(case when [35-49Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M50-59Yrs] = sum(case when [50-59Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M60-69Yrs] = sum(case when [60-69Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M70+Yrs] = sum(case when [70+Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[Males]	= sum(case when Gender = 'M' then 1 else 0 end)
		,[F0-28Day] = sum(case when [0-28Day] != 0 and Gender = 'F' then 1 else 0 end)
		,[F1-11Mon] = sum(case when [1-11Mon] != 0 and Gender = 'F' then 1 else 0 end)
		,[F1-4Yrs] = sum(case when [1-4Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F5-9Yrs] = sum(case when [5-9Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F10-14Yrs] = sum(case when [10-14Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F15-17Yrs] = sum(case when [15-17Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F18-19Yrs] = sum(case when [18-19Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F20-34Yrs] = sum(case when [20-34Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F35-49Yrs] = sum(case when [35-49Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F50-59Yrs] = sum(case when [50-59Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F60-69Yrs] = sum(case when [60-69Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F70+Yrs]	= sum(case when [70+Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[Females]	= sum(case when Gender = 'F' then 1 else 0 end)
		,[Total]	= count(1)
	from @Malaria
	group by MorbidityID
),
y as (select 
		 MorbidityID = case when MorbidityID = 10 then 9 else 13 end
		,[M0-28Day]	,[M1-11Mon]	,[M1-4Yrs]	,[M5-9Yrs]	,[M10-14Yrs]	,[M15-17Yrs]	,[M18-19Yrs]	,[M20-34Yrs]	,[M35-49Yrs]
		,[M50-59Yrs],[M60-69Yrs]	,[M70+Yrs]	,[Males]	,[F0-28Day]	,[F1-11Mon]	,[F1-4Yrs]	,[F5-9Yrs]	,[F10-14Yrs]
		,[F15-17Yrs]	,[F18-19Yrs]	,[F20-34Yrs]	,[F35-49Yrs]	,[F50-59Yrs]	,[F60-69Yrs]	,[F70+Yrs]	,[Females]	,[Total]
from x),
a as (select * from x 
		union all 
	 select * from y)

		update d set
				 d.[M0-28Day] = a.[M0-28Day]
				,d.[M1-11Mon] = a.[M1-11Mon]
				,d.[M1-4Yrs] = a.[M1-4Yrs]
				,d.[M5-9Yrs] = a.[M5-9Yrs]
				,d.[M10-14Yrs] = a.[M10-14Yrs]
				,d.[M15-17Yrs] = a.[M15-17Yrs]
				,d.[M18-19Yrs] = a.[M18-19Yrs]
				,d.[M20-34Yrs] = a.[M20-34Yrs]
				,d.[M35-49Yrs] = a.[M35-49Yrs]
				,d.[M50-59Yrs] = a.[M50-59Yrs]
				,d.[M60-69Yrs] = a.[M60-69Yrs]
				,d.[M70+Yrs] = a.[M70+Yrs]
				,d.[Males]	= a.[Males]
				,d.[F0-28Day] = a.[F0-28Day]
				,d.[F1-11Mon] = a.[F1-11Mon]
				,d.[F1-4Yrs] = a.[F1-4Yrs]
				,d.[F5-9Yrs] = a.[F5-9Yrs]
				,d.[F10-14Yrs] = a.[F10-14Yrs]
				,d.[F15-17Yrs] = a.[F15-17Yrs]
				,d.[F18-19Yrs] = a.[F18-19Yrs]
				,d.[F20-34Yrs] = a.[F20-34Yrs]
				,d.[F35-49Yrs] = a.[F35-49Yrs]
				,d.[F50-59Yrs] = a.[F50-59Yrs]
				,d.[F60-69Yrs] = a.[F60-69Yrs]
				,d.[F70+Yrs]	= a.[F70+Yrs]
				,d.[Females]	= a.[Females]
				,d.[Total]	= a.[Total]
		from @Display d, a
		where d.MorbidityID = a.MorbidityID

		select
			 Description
			,[M0-28Day]	,[M1-11Mon]	,[M1-4Yrs],[M5-9Yrs],[M10-14Yrs],[M15-17Yrs],[M18-19Yrs],[M20-34Yrs],[M35-49Yrs]
			,[M50-59Yrs],[M60-69Yrs],[M70+Yrs],[Males],[F0-28Day],[F1-11Mon],[F1-4Yrs],[F5-9Yrs],[F10-14Yrs]
			,[F15-17Yrs],[F18-19Yrs],[F20-34Yrs],[F35-49Yrs],[F50-59Yrs],[F60-69Yrs],[F70+Yrs],[Females],[Total]		
		from @Display order by ID

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_morbidityV =====

create proc sp_report_morbidityV
(@begin_date date, @end_date date)
as
begin
	declare 
		 @Count			int = 1
		,@ID			int
		,@Description	nvarchar(500)
		,@StartOfYear	date = convert(date, dateadd(yy,datediff(yy,0,@begin_date),0))
		,@EndOfYear		date = convert(date,dateadd(year,datediff(year,0,@begin_date)+1,-1))


	truncate table rpt.MorbidityPatientTable
	truncate table rpt.MorbidityCategoryTable
	truncate table rpt.MorbidityMalariaTable
	truncate table rpt.MorbidityRawTable
	truncate table rpt.MorbidityDisplayTable


	/* ALL PATIENTS */
	insert rpt.MorbidityPatientTable(PatientID,Vol)
	select
		 Patient_ID
		,Vol = count(1) 
	from attendance 
	where Start_Dt between @StartOfYear and @EndOfYear
	group by Patient_ID


	/* ALL Mobidity Raw Cases */
	insert rpt.MorbidityRawTable
	select
		 AttendanceID = a.Attendance_ID
		,DiagnosisID = ad.id
		,MorbidityID = d.MorbidityID
		,AgeDay = datediff(day,p.Birth_Dt, ad.Diagnosis_Dt)
		,AgeMon = datediff(month,p.Birth_Dt, ad.Diagnosis_Dt)
		,AgeYrs = datediff(year,p.Birth_Dt, ad.Diagnosis_Dt)
		,Gender	= p.Gender_ID
		,New = (case when c.Vol > 1 then 'N' else 'Y' end)
		,Old = (case when c.Vol > 1 then 'Y' else 'N' end)
		,Ref = (case when a.Outcome_ID = 4 then 'Y' else 'N' end )
		,0,0,0,0,0,0,0,0,0,0,0,0,0
	from Attendance_Diagnosis ad
	,Diagnosis_List d
	,Attendance a
	,patients p
	,rpt.MorbidityPatientTable c
	where ad.Diagnosis_ID = d.Diagnosis_ID
	and ad.Attendance_ID =  a.Attendance_ID
	and a.Patient_ID = p.Patient_ID
	and p.Patient_ID = c.PatientID
	and ad.Diagnosis_Dt between @begin_date and @end_date


	-------,[0-28Day],[1-11Mon],[1-4Yrs],[5-9Yrs],[10-14Yrs],[15-17Yrs],[18-19Yrs],[20-34Yrs],[35-49Yrs],[50-59Yrs],[60-69Yrs],[70+Yrs]
	insert rpt.MorbidityMalariaTable(AttendanceID, MorbidityID,AgeDay,AgeMon,AgeYrs,Gender,New,Rat,Ref)
	select
		 AttendanceID = a.Attendance_ID
		,MorbidityID = case when a.Attendance_Type_ID in (6,7) then 14 else 10 end
		,AgeDay = datediff(day,p.Birth_Dt, a.Start_Dt)
		,AgeMon = datediff(month,p.Birth_Dt, a.Start_Dt)
		,AgeYrs = datediff(year,p.Birth_Dt, a.Start_Dt)
		,Gender	= p.Gender_ID
		,New = 'Y'
		,Old = 'N'
		,Ref = 'N'
	from attendance a
	,Patients p
	where a.Patient_ID = p.Patient_ID
	and a.Start_Dt between  @begin_date and @end_date
	and a.Attendance_ID in
	(select
		w.Attendance_ID
	from attendance w
	,Attendance_Service v
	,Service_List s
	,Service_Category c, Service_Groups g
	where w.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and g.Group_ID = 2
	and s.Code in ('INVE03D','INVE122')
	and w.Start_Dt between  @begin_date and @end_date
	)

	update rpt.MorbidityMalariaTable set [0-28Day] = 1, Done = 1 where AgeDay between 0 and 28 and Done = 0
	update rpt.MorbidityMalariaTable set [1-11Mon] = 1, Done = 1 where AgeMon between 1 and 11 and Done = 0
	update rpt.MorbidityMalariaTable set [1-4Yrs] = 1, Done = 1 where AgeYrs between 1 and 4 and Done = 0
	update rpt.MorbidityMalariaTable set [5-9Yrs] = 1, Done = 1 where AgeYrs between 5 and 9 and Done = 0
	update rpt.MorbidityMalariaTable set [10-14Yrs] = 1, Done = 1 where AgeYrs between 10 and 14 and Done = 0
	update rpt.MorbidityMalariaTable set [15-17Yrs] = 1, Done = 1 where AgeYrs between 15 and 17 and Done = 0
	update rpt.MorbidityMalariaTable set [18-19Yrs] = 1, Done = 1 where AgeYrs between 18 and 19 and Done = 0
	update rpt.MorbidityMalariaTable set [20-34Yrs] = 1, Done = 1 where AgeYrs between 20 and 34 and Done = 0
	update rpt.MorbidityMalariaTable set [35-49Yrs] = 1, Done = 1 where AgeYrs between 35 and 49 and Done = 0
	update rpt.MorbidityMalariaTable set [50-59Yrs] = 1, Done = 1 where AgeYrs between 50 and 59 and Done = 0
	update rpt.MorbidityMalariaTable set [60-69Yrs] = 1, Done = 1 where AgeYrs between 60 and 69 and Done = 0
	update rpt.MorbidityMalariaTable set [70+Yrs] = 1, Done = 1 where AgeYrs >=70 and Done = 0

	update rpt.MorbidityRawTable set [0-28Day] = 1, Done = 1 where AgeDay between 0 and 28 and Done = 0
	update rpt.MorbidityRawTable set [1-11Mon] = 1, Done = 1 where AgeMon between 1 and 11 and Done = 0
	update rpt.MorbidityRawTable set [1-4Yrs] = 1, Done = 1 where AgeYrs between 1 and 4 and Done = 0
	update rpt.MorbidityRawTable set [5-9Yrs] = 1, Done = 1 where AgeYrs between 5 and 9 and Done = 0
	update rpt.MorbidityRawTable set [10-14Yrs] = 1, Done = 1 where AgeYrs between 10 and 14 and Done = 0
	update rpt.MorbidityRawTable set [15-17Yrs] = 1, Done = 1 where AgeYrs between 15 and 17 and Done = 0
	update rpt.MorbidityRawTable set [18-19Yrs] = 1, Done = 1 where AgeYrs between 18 and 19 and Done = 0
	update rpt.MorbidityRawTable set [20-34Yrs] = 1, Done = 1 where AgeYrs between 20 and 34 and Done = 0
	update rpt.MorbidityRawTable set [35-49Yrs] = 1, Done = 1 where AgeYrs between 35 and 49 and Done = 0
	update rpt.MorbidityRawTable set [50-59Yrs] = 1, Done = 1 where AgeYrs between 50 and 59 and Done = 0
	update rpt.MorbidityRawTable set [60-69Yrs] = 1, Done = 1 where AgeYrs between 60 and 69 and Done = 0
	update rpt.MorbidityRawTable set [70+Yrs] = 1, Done = 1 where AgeYrs >=70 and Done = 0

	insert rpt.MorbidityCategoryTable(ID,description)
	select CategoryID, Description from GHSMorbidITYCategoryTable

	while @Count != 0
	begin
		select top 1
			@ID = ID, @Description = description
		from rpt.MorbidityCategoryTable order by ID

		insert rpt.MorbidityDisplayTable(Description) values (@Description)

		insert rpt.MorbidityDisplayTable(MorbidityID,Description)
		select MorbidityID,Description
		from GHSMorbidityHeaderTable where CategoryID = @ID
		order by 1 asc

		delete from rpt.MorbidityCategoryTable where ID = @ID

		select @Count = count(1) from rpt.MorbidityCategoryTable
	end

	/* ALL NEW CASES */
	update rpt.MorbidityDisplayTable set
		 [M0-28Day] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[0-28Day] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M1-11Mon] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[1-11Mon] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M1-4Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[1-4Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M5-9Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[5-9Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M10-14Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[10-14Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M15-17Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[15-17Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M18-19Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[18-19Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M20-34Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[20-34Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M35-49Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[35-49Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M50-59Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[50-59Yrs] != 0 and  r.New = 'Y' and r.Gender = 'M')
		,[M60-69Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[60-69Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M70+Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[70+Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[Males]	= (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.New = 'Y' and r.Gender = 'M')
		,[F0-28Day] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[0-28Day] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F1-11Mon] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[1-11Mon] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F1-4Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[1-4Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F5-9Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[5-9Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F10-14Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[10-14Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F15-17Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[15-17Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F18-19Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[18-19Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F20-34Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[20-34Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F35-49Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[35-49Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F50-59Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[50-59Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F60-69Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[60-69Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F70+Yrs] = (select  count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.[70+Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[Females]	= (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.New = 'Y' and r.Gender = 'F')
		,[Total]	= (select count(1) from rpt.MorbidityRawTable r where r.MorbidityID = d.MorbidityID and r.New = 'Y')
	from rpt.MorbidityDisplayTable d
	where d.MorbidityID between 1 and 100
	
	/*TOTAL NEW CASES */
	update rpt.MorbidityDisplayTable set
		 [M0-28Day] = (select count(1) from rpt.MorbidityRawTable r where r.[0-28Day] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M1-11Mon] = (select count(1) from rpt.MorbidityRawTable r where r.[1-11Mon] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M1-4Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[1-4Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M5-9Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[5-9Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M10-14Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[10-14Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M15-17Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[15-17Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M18-19Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[18-19Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M20-34Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[20-34Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M35-49Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[35-49Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M50-59Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[50-59Yrs] != 0 and  r.New = 'Y' and r.Gender = 'M')
		,[M60-69Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[60-69Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[M70+Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[70+Yrs] != 0 and r.New = 'Y' and r.Gender = 'M')
		,[Males]	= (select count(1) from rpt.MorbidityRawTable r where r.New = 'Y' and r.Gender = 'M')
		,[F0-28Day] = (select count(1) from rpt.MorbidityRawTable r where r.[0-28Day] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F1-11Mon] = (select count(1) from rpt.MorbidityRawTable r where r.[1-11Mon] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F1-4Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[1-4Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F5-9Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[5-9Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F10-14Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[10-14Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F15-17Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[15-17Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F18-19Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[18-19Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F20-34Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[20-34Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F35-49Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[35-49Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F50-59Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[50-59Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F60-69Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[60-69Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[F70+Yrs] = (select  count(1) from rpt.MorbidityRawTable r where r.[70+Yrs] != 0 and r.New = 'Y' and r.Gender = 'F')
		,[Females]	= (select count(1) from rpt.MorbidityRawTable r where r.New = 'Y' and r.Gender = 'F')
		,[Total]	= (select count(1) from rpt.MorbidityRawTable r where r.New = 'Y')
	from rpt.MorbidityDisplayTable d
	where d.MorbidityID = 96


	----REATTENDANCE
	update rpt.MorbidityDisplayTable set
		 [M0-28Day] = (select count(1) from rpt.MorbidityRawTable r where r.[0-28Day] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M1-11Mon] = (select count(1) from rpt.MorbidityRawTable r where r.[1-11Mon] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M1-4Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[1-4Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M5-9Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[5-9Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M10-14Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[10-14Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M15-17Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[15-17Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M18-19Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[18-19Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M20-34Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[20-34Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M35-49Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[35-49Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M50-59Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[50-59Yrs] != 0 and  r.Rat = 'Y' and r.Gender = 'M')
		,[M60-69Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[60-69Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[M70+Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[70+Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'M')
		,[Males]	= (select count(1) from rpt.MorbidityRawTable r where r.Rat = 'Y' and r.Gender = 'M')
		,[F0-28Day] = (select count(1) from rpt.MorbidityRawTable r where r.[0-28Day] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F1-11Mon] = (select count(1) from rpt.MorbidityRawTable r where r.[1-11Mon] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F1-4Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[1-4Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F5-9Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[5-9Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F10-14Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[10-14Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F15-17Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[15-17Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F18-19Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[18-19Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F20-34Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[20-34Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F35-49Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[35-49Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F50-59Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[50-59Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F60-69Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[60-69Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[F70+Yrs] = (select  count(1) from rpt.MorbidityRawTable r where r.[70+Yrs] != 0 and r.Rat = 'Y' and r.Gender = 'F')
		,[Females]	= (select count(1) from rpt.MorbidityRawTable r where r.Rat = 'Y' and r.Gender = 'F')
		,[Total]	= (select count(1) from rpt.MorbidityRawTable r where r.Rat = 'Y')
	from rpt.MorbidityDisplayTable d
	where d.MorbidityID = 97

	/* REFERALS */
	update rpt.MorbidityDisplayTable set
		 [M0-28Day] = (select count(1) from rpt.MorbidityRawTable r where r.[0-28Day] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M1-11Mon] = (select count(1) from rpt.MorbidityRawTable r where r.[1-11Mon] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M1-4Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[1-4Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M5-9Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[5-9Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M10-14Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[10-14Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M15-17Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[15-17Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M18-19Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[18-19Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M20-34Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[20-34Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M35-49Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[35-49Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M50-59Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[50-59Yrs] != 0 and  r.Ref = 'Y' and r.Gender = 'M')
		,[M60-69Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[60-69Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[M70+Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[70+Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'M')
		,[Males]	= (select count(1) from rpt.MorbidityRawTable r where r.Ref = 'Y' and r.Gender = 'M')
		,[F0-28Day] = (select count(1) from rpt.MorbidityRawTable r where r.[0-28Day] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F1-11Mon] = (select count(1) from rpt.MorbidityRawTable r where r.[1-11Mon] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F1-4Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[1-4Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F5-9Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[5-9Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F10-14Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[10-14Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F15-17Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[15-17Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F18-19Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[18-19Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F20-34Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[20-34Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F35-49Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[35-49Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F50-59Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[50-59Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F60-69Yrs] = (select count(1) from rpt.MorbidityRawTable r where r.[60-69Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[F70+Yrs] = (select  count(1) from rpt.MorbidityRawTable r where r.[70+Yrs] != 0 and r.Ref = 'Y' and r.Gender = 'F')
		,[Females]	= (select count(1) from rpt.MorbidityRawTable r where r.Ref = 'Y' and r.Gender = 'F')
		,[Total]	= (select count(1) from rpt.MorbidityRawTable r where r.Ref = 'Y')
	from rpt.MorbidityDisplayTable d
	where d.MorbidityID = 98

 ;with x as(
	select
		 MorbidityID
		,[M0-28Day] = sum(case when [0-28Day] != 0 and Gender = 'M' then 1 else 0 end)
		,[M1-11Mon] = sum(case when [1-11Mon] != 0 and Gender = 'M' then 1 else 0 end)
		,[M1-4Yrs] = sum(case when [1-4Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M5-9Yrs] = sum(case when [5-9Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M10-14Yrs] = sum(case when [10-14Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M15-17Yrs] = sum(case when [15-17Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M18-19Yrs] = sum(case when [18-19Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M20-34Yrs] = sum(case when [20-34Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M35-49Yrs] = sum(case when [35-49Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M50-59Yrs] = sum(case when [50-59Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M60-69Yrs] = sum(case when [60-69Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[M70+Yrs] = sum(case when [70+Yrs] != 0 and Gender = 'M' then 1 else 0 end)
		,[Males]	= sum(case when Gender = 'M' then 1 else 0 end)
		,[F0-28Day] = sum(case when [0-28Day] != 0 and Gender = 'F' then 1 else 0 end)
		,[F1-11Mon] = sum(case when [1-11Mon] != 0 and Gender = 'F' then 1 else 0 end)
		,[F1-4Yrs] = sum(case when [1-4Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F5-9Yrs] = sum(case when [5-9Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F10-14Yrs] = sum(case when [10-14Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F15-17Yrs] = sum(case when [15-17Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F18-19Yrs] = sum(case when [18-19Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F20-34Yrs] = sum(case when [20-34Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F35-49Yrs] = sum(case when [35-49Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F50-59Yrs] = sum(case when [50-59Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F60-69Yrs] = sum(case when [60-69Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[F70+Yrs]	= sum(case when [70+Yrs] != 0 and Gender = 'F' then 1 else 0 end)
		,[Females]	= sum(case when Gender = 'F' then 1 else 0 end)
		,[Total]	= count(1)
	from rpt.MorbidityMalariaTable
	group by MorbidityID
),
y as (select 
		 MorbidityID = case when MorbidityID = 10 then 9 else 13 end
		,[M0-28Day]	,[M1-11Mon]	,[M1-4Yrs]	,[M5-9Yrs]	,[M10-14Yrs]	,[M15-17Yrs]	,[M18-19Yrs]	,[M20-34Yrs]	,[M35-49Yrs]
		,[M50-59Yrs],[M60-69Yrs]	,[M70+Yrs]	,[Males]	,[F0-28Day]	,[F1-11Mon]	,[F1-4Yrs]	,[F5-9Yrs]	,[F10-14Yrs]
		,[F15-17Yrs]	,[F18-19Yrs]	,[F20-34Yrs]	,[F35-49Yrs]	,[F50-59Yrs]	,[F60-69Yrs]	,[F70+Yrs]	,[Females]	,[Total]
from x),
a as (select * from x 
		union all 
	 select * from y)

		update d set
				 d.[M0-28Day] = a.[M0-28Day]
				,d.[M1-11Mon] = a.[M1-11Mon]
				,d.[M1-4Yrs] = a.[M1-4Yrs]
				,d.[M5-9Yrs] = a.[M5-9Yrs]
				,d.[M10-14Yrs] = a.[M10-14Yrs]
				,d.[M15-17Yrs] = a.[M15-17Yrs]
				,d.[M18-19Yrs] = a.[M18-19Yrs]
				,d.[M20-34Yrs] = a.[M20-34Yrs]
				,d.[M35-49Yrs] = a.[M35-49Yrs]
				,d.[M50-59Yrs] = a.[M50-59Yrs]
				,d.[M60-69Yrs] = a.[M60-69Yrs]
				,d.[M70+Yrs] = a.[M70+Yrs]
				,d.[Males]	= a.[Males]
				,d.[F0-28Day] = a.[F0-28Day]
				,d.[F1-11Mon] = a.[F1-11Mon]
				,d.[F1-4Yrs] = a.[F1-4Yrs]
				,d.[F5-9Yrs] = a.[F5-9Yrs]
				,d.[F10-14Yrs] = a.[F10-14Yrs]
				,d.[F15-17Yrs] = a.[F15-17Yrs]
				,d.[F18-19Yrs] = a.[F18-19Yrs]
				,d.[F20-34Yrs] = a.[F20-34Yrs]
				,d.[F35-49Yrs] = a.[F35-49Yrs]
				,d.[F50-59Yrs] = a.[F50-59Yrs]
				,d.[F60-69Yrs] = a.[F60-69Yrs]
				,d.[F70+Yrs]	= a.[F70+Yrs]
				,d.[Females]	= a.[Females]
				,d.[Total]	= a.[Total]
		from rpt.MorbidityDisplayTable d, a
		where d.MorbidityID = a.MorbidityID

		select
			 Description
			,[M0-28Day]	,[M1-11Mon]	,[M1-4Yrs],[M5-9Yrs],[M10-14Yrs],[M15-17Yrs],[M18-19Yrs],[M20-34Yrs],[M35-49Yrs]
			,[M50-59Yrs],[M60-69Yrs],[M70+Yrs],[Males],[F0-28Day],[F1-11Mon],[F1-4Yrs],[F5-9Yrs],[F10-14Yrs]
			,[F15-17Yrs],[F18-19Yrs],[F20-34Yrs],[F35-49Yrs],[F50-59Yrs],[F60-69Yrs],[F70+Yrs],[Females],[Total]		
		from rpt.MorbidityDisplayTable order by ID

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_outpatient_stmt =====

CREATE proc [dbo].[sp_report_outpatient_stmt]
(
	 @begin_date	date
	,@end_date		date
)
as
begin


	declare @data table (id int identity primary key
					,Gender	char(1) not null
					,Age_y	int		not null
					,Age_m	int		not null
					,Age_d	int		not null
					,OldNew	char(1)	not null
					,Mode	char(1) not null
					,group_id smallint not null default(0))


	declare @stmt table (AgeGroup		varchar(100) not null primary key
						,InsNewMale		int not null
						,InsNewFemale	int not null
						,InsOldMale		int not null
						,InsOldFemale	int not null
						,PrvNewMale		int not null
						,PrvNewFemale	int not null
						,PrvOldMale		int not null
						,PrvOldFemale	int not null
						,TotalMale		int not null
						,TotalFemale	int not null
						,Total			int not null)

		insert into @data
		select
			 Gender = p.Gender_ID
			,Age_y = datediff(year, p.Birth_Dt, a.Create_Dt)
			,Age_m = (case when datediff(month, p.Birth_Dt, a.Start_Dt)  < 12 then 1 else 0 end)
			,Age_d = (case when datediff(day, p.Birth_Dt, a.Start_Dt)  < 29 then 1 else 0 end)
			--,OldNew = (case when year(p.Create_Dt) >= year(@begin_date)  then 'N' else  'O' end)
			,OldNew = (case when p.Enroll_Dt >= @begin_date  then 'N' else  'O' end)
			,Mode = (case when a.payment_mode_id = 2 then 'I' else 'N' end)
			,group_id = 0
		from attendance a, patients p
		where a.patient_id = p.patient_id
		and a.Start_Dt between @begin_date  and @end_date
		and a.OPD_IPD_ID = 1

		update @data set group_id = dbo.fn_get_rpt_age_group_id(Age_y, Age_m, Age_d)

		insert into @stmt
		select
			 description
			,InsNewMale		= (select count(1) from @data where mode = 'I' and Gender = 'M' and OldNew = 'N' and group_id = g.group_id)
			,InsNewFemale	= (select count(1) from @data where mode = 'I' and Gender = 'F' and OldNew = 'N' and group_id = g.group_id)
			,InsOldMale		= (select count(1) from @data where mode = 'I' and Gender = 'M' and OldNew = 'O' and group_id = g.group_id)	
			,InsOldFemale	= (select count(1) from @data where mode = 'I' and Gender = 'F' and OldNew = 'O' and group_id = g.group_id)	
			,PrvNewMale		= (select count(1) from @data where mode = 'N' and Gender = 'M' and OldNew = 'N' and group_id = g.group_id)
			,PrvNewFemale	= (select count(1) from @data where mode = 'N' and Gender = 'F' and OldNew = 'N' and group_id = g.group_id)
			,PrvOldMale		= (select count(1) from @data where mode = 'N' and Gender = 'M' and OldNew = 'O' and group_id = g.group_id)	
			,PrvOldFemale	= (select count(1) from @data where mode = 'N' and Gender = 'F' and OldNew = 'O' and group_id = g.group_id)
			,TotalMale		= (select count(1) from @data where Gender = 'M' and group_id = g.group_id)	
			,TotalFemale	= (select count(1) from @data where Gender = 'F' and group_id = g.group_id)
			,Total			= (select count(1) from @data where group_id = g.group_id)
		from rpt_age_groups g

		insert into @stmt
		select
			 description	= 'Total All Ages'
			,InsNewMale		= (select count(1) from @data where mode = 'I' and Gender = 'M' and OldNew = 'N')
			,InsNewFemale	= (select count(1) from @data where mode = 'I' and Gender = 'F' and OldNew = 'N')
			,InsOldMale		= (select count(1) from @data where mode = 'I' and Gender = 'M' and OldNew = 'O')	
			,InsOldFemale	= (select count(1) from @data where mode = 'I' and Gender = 'F' and OldNew = 'O')	
			,PrvNewMale		= (select count(1) from @data where mode = 'N' and Gender = 'M' and OldNew = 'N')
			,PrvNewFemale	= (select count(1) from @data where mode = 'N' and Gender = 'F' and OldNew = 'N')
			,PrvOldMale		= (select count(1) from @data where mode = 'N' and Gender = 'M' and OldNew = 'O')	
			,PrvOldFemale	= (select count(1) from @data where mode = 'N' and Gender = 'F' and OldNew = 'O')
			,TotalMale		= (select count(1) from @data where Gender = 'M')	
			,TotalFemale	= (select count(1) from @data where Gender = 'F')
			,Total			= (select count(1) from @data)

			select * from @stmt
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_outpatient_stmt_IPD =====
CREATE proc [dbo].[sp_report_outpatient_stmt_IPD]
(
	 @begin_date	date
	,@end_date		date
)
as
begin


	declare @data table (id int identity primary key
					,Gender	char(1) not null
					,Age_y	int		not null
					,Age_m	int		not null
					,Age_d	int		not null
					,LivDed	char(1)	not null
					,Mode	char(1) not null
					,group_id smallint not null default(0))


	declare @stmt table (AgeGroup		varchar(100) not null primary key
						,InsTotMale		int not null
						,InsTotFemale	int not null
						,InsDedMale		int not null
						,InsDedFemale	int not null
						,PrvTotMale		int not null
						,PrvTotFemale	int not null
						,PrvDedMale		int not null
						,PrvDedFemale	int not null
						,TotalMale		int not null
						,TotalFemale	int not null
						,Total			int not null)

		insert into @data
		select
			 Gender = p.Gender_ID
			,Age_y = datediff(year, p.Birth_Dt, a.Start_Dt)
			,Age_m = (case when datediff(month, p.Birth_Dt, a.Start_Dt)  < 12 then 1 else 0 end)
			,Age_d = (case when datediff(day, p.Birth_Dt, a.Start_Dt)  < 29 then 1 else 0 end)
			,LivDed = (case when a.Outcome_ID = 5 then 'D' else  'L' end)
			,Mode = (case when a.payment_mode_id = 2 then 'I' else 'N' end)
			,group_id = 0
		from attendance a, patients p
		where a.patient_id = p.patient_id
		and a.Start_Dt between @begin_date  and @end_date
		and a.OPD_IPD_ID = 2


		update @data set group_id = dbo.fn_get_rpt_age_group_id(Age_y, Age_m, Age_d)

		insert into @stmt
		select
			 description
			,InsTotMale		= (select count(1) from @data where mode = 'I' and Gender = 'M' and  group_id = g.group_id)
			,InsTotFemale	= (select count(1) from @data where mode = 'I' and Gender = 'F' and group_id = g.group_id)
			,InsDedMale		= (select count(1) from @data where mode = 'I' and Gender = 'M' and LivDed = 'D' and group_id = g.group_id)	
			,InsDedFemale	= (select count(1) from @data where mode = 'I' and Gender = 'F' and LivDed = 'D' and group_id = g.group_id)	
			,PrvTotMale		= (select count(1) from @data where mode = 'N' and Gender = 'M' and group_id = g.group_id)
			,PrvTotFemale	= (select count(1) from @data where mode = 'N' and Gender = 'F' and group_id = g.group_id)
			,PrvDedMale		= (select count(1) from @data where mode = 'N' and Gender = 'M' and LivDed = 'D' and group_id = g.group_id)	
			,PrvDedFemale	= (select count(1) from @data where mode = 'N' and Gender = 'F' and LivDed = 'D' and group_id = g.group_id)
			,TotalMale		= (select count(1) from @data where Gender = 'M' and group_id = g.group_id)	
			,TotalFemale	= (select count(1) from @data where Gender = 'F' and group_id = g.group_id)
			,Total			= (select count(1) from @data where group_id = g.group_id)
		from rpt_age_groups g

		insert into @stmt
		select
			 description	= 'Total All Ages'
			,InsTotMale		= (select count(1) from @data where mode = 'I' and Gender = 'M')
			,InsTotFemale	= (select count(1) from @data where mode = 'I' and Gender = 'F')
			,InsDedMale		= (select count(1) from @data where mode = 'I' and Gender = 'M' and LivDed = 'D')	
			,InsDedFemale	= (select count(1) from @data where mode = 'I' and Gender = 'F' and LivDed = 'D')	
			,PrvTotMale		= (select count(1) from @data where mode = 'N' and Gender = 'M')
			,PrvTotFemale	= (select count(1) from @data where mode = 'N' and Gender = 'F')
			,PrvDedMale		= (select count(1) from @data where mode = 'N' and Gender = 'M' and LivDed = 'D')	
			,PrvDedFemale	= (select count(1) from @data where mode = 'N' and Gender = 'F' and LivDed = 'D')
			,TotalMale		= (select count(1) from @data where Gender = 'M')	
			,TotalFemale	= (select count(1) from @data where Gender = 'F')
			,Total			= (select count(1) from @data)

			select * from @stmt
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_OutPatientRegister =====
create proc sp_report_OutPatientRegister
(@begin_date date
,@end_date date)
as
begin

	declare @Patients table
	(
		 PatientID		int not null primary key
		,EnrollDate		date not null
		,Cards			int not null default(0)
	)

	declare @Cards table
	(
		 PatientID		int not null primary key
		,Cards			int not null default(0)
	)

	insert @Patients(PatientID,EnrollDate)
	select p.Patient_ID,p.Enroll_Dt 
	from  Patients p
	where p.Patient_ID in
	(select distinct Patient_ID from attendance a where a.Start_Dt between @begin_date and @end_date)

	insert @Cards(PatientID,Cards)
	select
		 PatientID = p.PatientID
		,Cards = count(1)
	from @Patients p, Patient_Cards c, Payment_Modes m
	where p.PatientID = c.Patient_ID
	and c.Payment_Mode_ID = m.Payment_Mode_ID
	and m.Billing_Module_ID = 2
	group by p.PatientID

	update p set
		p.Cards = c.Cards
	from @Patients p, @Cards c
	where p.PatientID = c.PatientID

	select 
		 Date = dbo.format$(convert(date, Start_Dt),'dd-MMM-yyyy')
		,PatientNumber = p.Folder_No
		,PatientName = p.First_Name +  isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name
		,Address = p.location
		,Age = p.Age
		,Sex = p.Gender_ID
		,New = convert(bit,case when a.Start_Dt = m.EnrollDate then 1 else 0 end)
		,Old = convert(bit,case when a.Start_Dt > m.EnrollDate then 1 else 0 end)
		,NHISPatient = case when m.Cards = 0 Then 'NO' else 'YES' end
	from attendance a, Patients p, @Patients m
	where a.Patient_ID = p.Patient_ID
	and p.Patient_ID = m.PatientID
	and a.Start_Dt between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Report_PhysicianPatientSeenII =====

create proc sp_Report_PhysicianPatientSeenII
(
	 @begin_date date
	,@end_date date
)
as
begin
	;with a as (
	select distinct
		 Username = n.LogUser
		,DateWorked = convert(date,n.LogDate)
		,PatientID = t.Patient_ID
	from MedicalNotesLogTable n, attendance t
	where n.AttendanceID = t.Attendance_ID
	and convert(date,n.LogDate) between @begin_date and @end_date
	),
	 b as (
	 select * from a
	 union all
	select distinct
		 Username = n.Create_By
		,DateWorked = convert(date,n.Create_Dt)
		,PatientID = t.Patient_ID
	from Attendance_Service n, attendance t
	where n.Attendance_ID = t.Attendance_ID
	and convert(date,n.Create_Dt) between @begin_date and @end_date
	 ),
	 c as (
	 select distinct * from b
	 union all
	 select distinct
		 Username = n.create_by
		,DateWorked = convert(date,n.create_dt)
		,PatientID = t.Patient_ID
	from attendance_service_results n, Attendance_Service s, attendance t
	where n.attendance_service_id = s.Attendance_Service_ID
	and s.Attendance_ID = t.Attendance_ID
	and convert(date,n.Create_Dt) between @begin_date and @end_date
	 ),
	  d as (
	  select distinct * from c
	 union all
	  select distinct
		 Username = n.PostingUser
		,DateWorked = convert(date,n.PostingDate)
		,PatientID = t.Patient_ID
	from CashPostingTable n, attendance t
	where n.AttendanceID = t.Attendance_ID
	and convert(date,n.PostingDate) between @begin_date and @end_date
	 ),
	 e as (
	  select distinct * from d
	 union all
	  select distinct
		 Username = n.created_by
		,DateWorked = convert(date,n.created_on)
		,PatientID = t.Patient_ID
	from attendance_vital_dates n, attendance t
	where n.attendance_id = t.Attendance_ID
	and convert(date,n.created_on) between @begin_date and @end_date
	),
	 f as (
	  select distinct * from e
	 union all
	  select distinct
		 Username = n.Create_By
		,DateWorked = convert(date,n.Create_Dt)
		,PatientID = t.Patient_ID
	from Attendance_Diagnosis n, attendance t
	where n.attendance_id = t.Attendance_ID
	and convert(date,n.Create_Dt) between @begin_date and @end_date
	),
	 g as (
	  select distinct * from f
	 union all
	  select distinct
		 Username = n.Create_By
		,DateWorked = convert(date,n.create_date)
		,PatientID = t.Patient_ID
	from inventory n, attendance t
	where n.tran_log_id = t.Tran_Log_ID
	and convert(date,n.create_date) between @begin_date and @end_date
	),
	 h as (
	  select distinct * from g
	 union all
	  select distinct
		 Username = n.created_by
		,DateWorked = convert(date,n.created_on)
		,PatientID = t.Patient_ID
	from attendance_service_requests n, attendance t
	where n.attendance_id = t.Attendance_ID
	and convert(date,n.created_on) between @begin_date and @end_date
	),
	 j as (
	  select distinct * from h
	 union all
	  select distinct
		 Username = n.created_by
		,DateWorked = convert(date,n.created_on)
		,PatientID = t.Patient_ID
	from attendance_product_requests n, attendance t
	where n.attendance_id = t.Attendance_ID
	and convert(date,n.created_on) between @begin_date and @end_date
	),
	 k as (
	  select distinct * from j
	 union all
	  select distinct
		 Username = t.Create_by
		,DateWorked = convert(date, t.Create_Dt)
		,PatientID = t.Patient_ID
	from attendance t
	where t.Attendance_ID = t.Attendance_ID
	and convert(date,t.Create_Dt) between @begin_date and @end_date
	),
	 p as (
	  select distinct * from k
	 union all
	  select distinct
		 Username = t.Create_by
		,DateWorked = convert(date, t.Create_Dt)
		,PatientID = t.Patient_ID
	from patients t
	where convert(date,t.Create_Dt) between @begin_date and @end_date
	),
	x as (
	 select distinct * from  p
	),
	dat as (
		select distinct
			 Department = upper(qd.name)
			,Username =  upper(p.Username)
			,DateWorked = p.DateWorked
			,PatientID = p.PatientID
		from p, User_Defaults usd, qdepts qd
		where p.Username = usd.SysUser_Name
		and usd.dept_id = qd.dept_id
		and p.Username != 'SA'
	)
	select
		 NB = row_number() over (order by Department asc, count(1) desc)
		,Department
		,Username	
		,PatientsSeen = count(1)
	from dat
	group by Department,Username
	order by Department asc, count(1) desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_procedures =====
create proc sp_report_procedures
(@begin_date date, @end_date date)
as
begin
	select
		[Procedure] = s.Description
		,Vol = dbo.format#(count(1),'#')
	from attendance_service a
	,Service_List s, Service_Category c
	where a.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = 3
	and a.Service_Dt between @begin_date and @end_date
	group by s.Description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_referrals_by_Age =====
CREATE proc sp_report_referrals_by_Age
(@begin_date date, @end_date date)
as
begin

	declare @data 
	table(id bigint not null primary key
	,diagnosis varchar(300) not null
	,AgeDay	bigint not null
	,AgeMon bigint not null
	,AgeYrs	bigint not null
	,Gender	char(1) not null
	,Dob	date	not null
	,DiagDt	date	not null)

	declare @display 
	table(id bigint not null primary key
		,[Diagnosis] varchar(300) not null
		,[M0-28Day]  int not null
		,[M1-11Mon]  int not null
		,[M1-4Yrs]	 int not null
		,[M5-9Yrs]   int not null
		,[M10-14Yrs]  int not null
		,[M15-17Yrs]  int not null
		,[M18-19Yrs]  int not null
		,[M20-34Yrs]  int not null
		,[M35-49Yrs]  int not null
		,[M50-59Yrs]  int not null
		,[M60-69Yrs]  int not null
		,[M70+Yrs]  int not null
		,[Males]	int not null
		,[F0-28Day]  int not null
		,[F1-11Fon]  int not null
		,[F1-4Yrs]  int not null
		,[F5-9Yrs]  int not null
		,[F10-14Yrs]  int not null
		,[F15-17Yrs]  int not null
		,[F18-19Yrs]  int not null
		,[F20-34Yrs]  int not null
		,[F35-49Yrs]  int not null
		,[F50-59Yrs]  int not null
		,[F60-69Yrs]  int not null
		,[F70+Yrs]  int not null
		,[Females]  int not null
		,[Total]  int not null)


	insert into @data
	select
		 Id = a.Attendance_ID
		,Diagnosis = 'Referral'
		,AgeDay = datediff(day,p.Birth_Dt, a.End_Dt)
		,AgeMon = datediff(month,p.Birth_Dt, a.End_Dt)
		,AgeYrs = datediff(year,p.Birth_Dt, a.End_Dt)
		,Gender	= p.Gender_ID
		,Dob	= p.Birth_Dt
		,DiagDt = a.End_Dt
	from  Attendance a, patients p
	where a.Patient_ID = p.Patient_ID
	and a.Outcome_ID = 4
	and a.End_Dt between @begin_date and @end_date

	insert into @display
	select
		 Id = d.id
		,Diagnosis = d.diagnosis
		,[M0-28Day] = (case when ((d.Gender = 'M') and (AgeDay < 29)) then 1 else 0 end)
		,[M1-11Mon] = (case when ((d.Gender = 'M') and (AgeMon between 1 and 11)) then 1 else 0 end)
		,[M1-4Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 1 and 4)) then 1 else 0 end)
		,[M5-9Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 5 and 9)) then 1 else 0 end)
		,[M10-14Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 10 and 14)) then 1 else 0 end)
		,[M15-17Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 15 and 17)) then 1 else 0 end)
		,[M18-19Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 18 and 19)) then 1 else 0 end)
		,[M20-34Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 20 and 34)) then 1 else 0 end)
		,[M35-49Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 35 and 49)) then 1 else 0 end)
		,[M50-59Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 50 and 59)) then 1 else 0 end)
		,[M60-69Yrs] = (case when ((d.Gender = 'M') and (AgeYrs between 60 and 69)) then 1 else 0 end)
		,[M70+Yrs] = (case when ((d.Gender = 'M') and (AgeYrs > 69)) then 1 else 0 end)
		,[Males] = (case when d.Gender = 'M'  then 1 else 0 end)
		,[F0-28Day] = (case when ((d.Gender = 'F') and (AgeDay < 29)) then 1 else 0 end)
		,[F1-11Fon] = (case when ((d.Gender = 'F') and (AgeMon between 1 and 11)) then 1 else 0 end)
		,[F1-4Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 1 and 4)) then 1 else 0 end)
		,[F5-9Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 5 and 9)) then 1 else 0 end)
		,[F10-14Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 10 and 14)) then 1 else 0 end)
		,[F15-17Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 15 and 17)) then 1 else 0 end)
		,[F18-19Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 18 and 19)) then 1 else 0 end)
		,[F20-34Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 20 and 34)) then 1 else 0 end)
		,[F35-49Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 35 and 49)) then 1 else 0 end)
		,[F50-59Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 50 and 59)) then 1 else 0 end)
		,[F60-69Yrs] = (case when ((d.Gender = 'F') and (AgeYrs between 60 and 69)) then 1 else 0 end)
		,[F70+Yrs] = (case when ((d.Gender = 'F') and (AgeYrs > 69)) then 1 else 0 end)
		,[Females] = (case when d.Gender = 'F'  then 1 else 0 end)
		,[Total] = (case when d.Gender in ('M','F')  then 1 else 0 end)
	from @data d

	select
		 Diagnosis = Diagnosis
		,[M0-28Day] = sum([M0-28Day])
		,[M1-11Mon] = sum([M1-11Mon])
		,[M1-4Yrs] = sum([M1-4Yrs])
		,[M5-9Yrs] = sum([M5-9Yrs])
		,[M10-14Yrs] = sum([M10-14Yrs])
		,[M15-17Yrs] = sum([M15-17Yrs])
		,[M18-19Yrs] = sum([M18-19Yrs])
		,[M20-34Yrs] = sum([M20-34Yrs])
		,[M35-49Yrs] = sum([M35-49Yrs])
		,[M50-59Yrs] = sum([M50-59Yrs])
		,[M60-69Yrs] = sum([M60-69Yrs])
		,[M70+Yrs] = sum([M70+Yrs])
		,[Males] = sum([Males])
		,[F0-28Day] = sum([F0-28Day])
		,[F1-11Fon] = sum([F1-11Fon])
		,[F1-4Yrs] = sum([F1-4Yrs])
		,[F5-9Yrs] = sum([F5-9Yrs])
		,[F10-14Yrs] = sum([F10-14Yrs])
		,[F15-17Yrs] = sum([F15-17Yrs])
		,[F18-19Yrs] = sum([F18-19Yrs])
		,[F20-34Yrs] = sum([F20-34Yrs])
		,[F35-49Yrs] = sum([F35-49Yrs])
		,[F50-59Yrs] = sum([F50-59Yrs])
		,[F60-69Yrs] = sum([F60-69Yrs])
		,[F70+Yrs] = sum([F70+Yrs])
		,[Females] = sum([Females])
		,[Total] = sum([Total])
	from @display
	group by Diagnosis
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_service_lab =====

CREATE proc sp_report_service_lab
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
	   ClaimID  =  a.Attendance_ID
	  ,EnteredOn = dbo.format$(v.Create_Dt, 'dd/MM/yyyy  hh:mm tt')
	  ,FolderNo =  p.Folder_No
	  ,Name		=  p.First_Name + isnull(' ' + p.Middle_Name,'')  + ' ' + p.Last_Name
	  ,Gender   = p.Gender_ID
	  ,Age		= datediff(year,p.Birth_Dt, v.service_Dt)
	  ,Mode		= b.Name
	  ,service  = s.Description
	  ,Amount	= dbo.format#(v.Amt,'#.##')
	  ,EnteredBy = v.Create_By
	from 
	patients p, attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where p.Patient_ID = a.Patient_ID
	and a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and t.Has_Value = 1
	and g.Group_ID = 2
	and b.Billing_Module_ID = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
	union all
	select 
	   ClaimID  =  null
	  ,EnteredOn = 'Totals: ' + dbo.format#(count(1),'#')
	  ,FolderNo =  ''
	  ,Name		=  ''
	  ,Gender   = ''
	  ,Age		= null
	  ,Mode		= ''
	  ,service  = ''
	  ,Amount	= dbo.format#(sum(v.Amt),'#.##')
	  ,EnteredBy = ''
	from 
	patients p, attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where p.Patient_ID = a.Patient_ID
	and a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and t.Has_Value = 1
	and g.Group_ID = 2
	and b.Billing_Module_ID = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_service_lab_company =====
CREATE proc sp_report_service_lab_company
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
	   ClaimID  =  a.Attendance_ID
	  ,EnteredOn = dbo.format$(v.Create_Dt, 'dd/MM/yyyy  hh:mm tt')
	  ,FolderNo =  p.Folder_No
	  ,Name		=  p.First_Name + isnull(' ' + p.Middle_Name,'')  + ' ' + p.Last_Name
	  ,Gender   = p.Gender_ID
	  ,Age		= datediff(year,p.Birth_Dt, v.service_Dt)
	  ,Mode		= b.Name
	  ,service  = s.Description
	  ,Amount	= dbo.format#(v.Amt,'#.##')
	  ,EnteredBy = v.Create_By
	from 
	patients p, attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where p.Patient_ID = a.Patient_ID
	and a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and t.Has_Value = 1
	and g.Group_ID = 2
	and b.Billing_Module_ID = 4
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
	union all
	select 
	   ClaimID  =  null
	  ,EnteredOn = 'Totals: ' + dbo.format#(count(1),'#')
	  ,FolderNo =  ''
	  ,Name		=  ''
	  ,Gender   = ''
	  ,Age		= null
	  ,Mode		= ''
	  ,service  = ''
	  ,Amount	= dbo.format#(sum(v.Amt),'#.##')
	  ,EnteredBy = ''
	from 
	patients p, attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where p.Patient_ID = a.Patient_ID
	and a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and t.Has_Value = 1
	and g.Group_ID = 2
	and b.Billing_Module_ID = 4
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_service_lab_NGO =====
create proc sp_report_service_lab_NGO
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
	   ClaimID  =  a.Attendance_ID
	  ,EnteredOn = dbo.format$(v.Create_Dt, 'dd/MM/yyyy  hh:mm tt')
	  ,FolderNo =  p.Folder_No
	  ,Name		=  p.First_Name + isnull(' ' + p.Middle_Name,'')  + ' ' + p.Last_Name
	  ,Gender   = p.Gender_ID
	  ,Age		= datediff(year,p.Birth_Dt, v.service_Dt)
	  ,Mode		= b.Name
	  ,service  = s.Description
	  ,Amount	= dbo.format#(v.Amt,'#.##')
	  ,EnteredBy = v.Create_By
	from 
	patients p, attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where p.Patient_ID = a.Patient_ID
	and a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and t.Has_Value = 1
	and g.Group_ID = 2
	and b.Billing_Module_ID = 3
	and v.Service_Dt between @begin_date and @end_date
	union all
	select 
	   ClaimID  =  null
	  ,EnteredOn = 'Totals: ' + dbo.format#(count(1),'#')
	  ,FolderNo =  ''
	  ,Name		=  ''
	  ,Gender   = ''
	  ,Age		= null
	  ,Mode		= ''
	  ,service  = ''
	  ,Amount	= dbo.format#(sum(v.Amt),'#.##')
	  ,EnteredBy = ''
	from 
	patients p, attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where p.Patient_ID = a.Patient_ID
	and a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and t.Has_Value = 1
	and g.Group_ID = 2
	and b.Billing_Module_ID = 3
	and v.Service_Dt between @begin_date and @end_date
	and v.Amt > 0.01
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_service_lab_NHIS =====
CREATE proc [dbo].[sp_report_service_lab_NHIS]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	select 
	   ClaimID  =  a.Attendance_ID
	  ,EnteredOn = dbo.format$(v.Create_Dt, 'dd/MM/yyyy  hh:mm tt')
	  ,FolderNo =  p.Folder_No
	  ,Name		=  p.First_Name + isnull(' ' + p.Middle_Name,'')  + ' ' + p.Last_Name
	  ,Gender   = p.Gender_ID
	  ,Age		= datediff(year,p.Birth_Dt, v.service_Dt)
	  ,Mode		= b.Name
	  ,service  = s.Description
	  ,Amount	= dbo.format#(v.Amt,'#.##')
	  ,EnteredBy = v.Create_By
	from 
	patients p, attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where p.Patient_ID = a.Patient_ID
	and a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and t.Has_Value = 1
	and g.Group_ID = 2
	and b.Billing_Module_ID = 2
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
	union all
	select 
	   ClaimID  =  null
	  ,EnteredOn = 'Totals: ' + dbo.format#(count(1),'#')
	  ,FolderNo =  ''
	  ,Name		=  ''
	  ,Gender   = ''
	  ,Age		= null
	  ,Mode		= ''
	  ,service  = ''
	  ,Amount	= dbo.format#(sum(v.Amt),'#.##')
	  ,EnteredBy = ''
	from 
	patients p, attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where p.Patient_ID = a.Patient_ID
	and a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and t.Has_Value = 1
	and g.Group_ID = 2
	and b.Billing_Module_ID = 2
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_service_revenue =====
CREATE proc [dbo].[sp_report_service_revenue]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
			
	select
			 Service = s.Description
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and g.Group_ID = 5
	and b.Billing_Module_ID = 1
	and t.Has_Value = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
	group by s.Description

	union all

		select
			 Service = 'Total'
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and g.Group_ID = 5
	and b.Billing_Module_ID = 1
	and t.Has_Value = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_service_revenue_lab =====

CREATE proc [dbo].[sp_report_service_revenue_lab]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
			
	select
			 Service = s.Description
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and g.Group_ID = 2
	and b.Billing_Module_ID = 1
	and t.Has_Value = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
	group by s.Description

	union all

		select
			 Service = 'Total'
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and g.Group_ID = 2
	and b.Billing_Module_ID = 1
	and t.Has_Value = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_service_revenue_lab_total =====
CREATE proc sp_report_service_revenue_lab_total
(
	 @begin_date	date
	,@end_date		date
)
as
begin
			
	select
			 Service = s.Description
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and g.Group_ID = 2
	--and b.Billing_Module_ID in (1,2)
	and v.payer = 'P'
	and t.Has_Value = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
	group by s.Description

	union all

		select
			 Service = 'Total'
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and g.Group_ID = 2
	--and b.Billing_Module_ID in (1,2)
	and v.payer = 'P'
	and t.Has_Value = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_service_revenue_nhis_acdpay =====

CREATE proc sp_report_service_revenue_nhis_acdpay
(
	 @begin_date	date
	,@end_date		date
)
as
begin
			
	select
			 Service = s.Description
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	--and g.Group_ID = 5
	and b.Billing_Module_ID = 2
	and t.Has_Value = 1
	and v.payer = 'A'
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
	group by s.Description

	union all

		select
			 Service = 'Total'
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	--and g.Group_ID = 5
	and b.Billing_Module_ID = 2
	and t.Has_Value = 1
	and v.payer = 'A'
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_service_revenue_nhis_psnpay =====
CREATE proc sp_report_service_revenue_nhis_psnpay
(
	 @begin_date	date
	,@end_date		date
)
as
begin
			
	select
			 Service = s.Description
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and g.Group_ID = 2
	and b.Billing_Module_ID = 2
	and t.Has_Value = 1
	and v.payer = 'P'
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
	group by s.Description

	union all

		select
			 Service = 'Total'
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	and g.Group_ID = 2
	and b.Billing_Module_ID = 2
	and t.Has_Value = 1
	and v.payer = 'P'
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_service_revenue_nhis_totpay =====

CREATE proc sp_report_service_revenue_nhis_totpay
(
	 @begin_date	date
	,@end_date		date
)
as
begin
			
	select
			 Service = s.Description
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	--and g.Group_ID = 5
	and b.Billing_Module_ID = 2
	and t.Has_Value = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
	group by s.Description

	union all

		select
			 Service = 'Total'
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	--and g.Group_ID = 5
	and b.Billing_Module_ID = 2
	and t.Has_Value = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_service_revenue_total =====
create proc [dbo].[sp_report_service_revenue_total]
(
	 @begin_date	date
	,@end_date		date
)
as
begin
			
	select
			 Service = s.Description
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	--and g.Group_ID = 2
	and b.Billing_Module_ID = 1
	and t.Has_Value = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
	group by s.Description

	union all

		select
			 Service = 'Total'
			,Amount = dbo.format#(sum(v.Amt),'#.##')
	from 
	 attendance a, Attendance_Service v, Service_List s, Attendance_Status t
	,Billing_Modules b, Service_Category c, Service_Groups g
	where a.Attendance_ID = v.Attendance_ID
	and v.Service_ID = s.Service_ID
	and s.Category_ID = c.Category_ID
	and c.Group_ID = g.Group_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = t.Status_ID
	--and g.Group_ID = 2
	and b.Billing_Module_ID = 1
	and t.Has_Value = 1
	and v.Amt > 0.01
	and v.Service_Dt between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_ServiceTariff =====

create proc sp_report_ServiceTariff
(@begin_Date date, @end_date date)
as
begin
	select
		 ID = l.Service_ID
		,Category = c.Description
		,Code = l.Code
		,Description = l.Description
		,Cash = dbo.Date_Service_Cost(l.Service_ID, 1, convert(date,getdate()))
		,NHIS = dbo.Date_Service_Cost(l.Service_ID, 2, convert(date,getdate()))
		,Corporate = dbo.Date_Service_Cost(l.Service_ID, 7, convert(Date,getdate()))
	from Service_List l, Service_Category c
	where l.Category_ID = c.Category_ID
	order by c.Category_ID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_top_Cases =====
create proc sp_report_top_Cases
	 @begin_date date
	,@end_date   date
as
begin
	select
		 SortNo = row_number() over (order by count(1) desc)
		,Description = d.Name
		,Cases = dbo.format#(count(1),'#')
	from attendance_diagnosis a, Diagnosis_List d
	where a.Diagnosis_ID = d.Diagnosis_ID
	and a.Diagnosis_Dt between @begin_date and @end_date
	group by d.Name
	order by count(1) desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_WalkInSalesForConsumables =====
CREATE proc sp_report_WalkInSalesForConsumables
(@begin_date date, @end_date date)
as
begin
	select
		 Item = p.Name
		,Qty = dbo.format#(sum(i.qty),'#')
		,Amount = dbo.format#(sum(i.amt),'#.##') 
	from inventory i, Product_Packages pp, Product_Types pt, products p
	,Product_SubCategory ps, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and pt.Product_ID = p.Product_ID
	and p.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and i.tran_type_id = 9
	and pc.Category_ID = 2
	and i.date between @begin_date and @end_date
	group by p.Name
	union all
	select
		 Item = 'Total'
		,Qty = ''
		,Amount = dbo.format#(sum(i.amt),'#.##')
	from inventory i, Product_Packages pp, Product_Types pt, products p
	,Product_SubCategory ps, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and pt.Product_ID = p.Product_ID
	and p.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and i.tran_type_id = 9
	and pc.Category_ID = 2
	and i.date between @begin_date and @end_date

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_report_WalkInSalesForDrugs =====
CREATE proc sp_report_WalkInSalesForDrugs
(@begin_date date, @end_date date)
as
begin
	select
		Item = p.Name
		,Qty = dbo.format#(sum(i.qty),'#')
		,Amount = dbo.format#(sum(i.amt),'#.##') 
	from inventory i, Product_Packages pp, Product_Types pt, products p
	,Product_SubCategory ps, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and pt.Product_ID = p.Product_ID
	and p.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and i.tran_type_id = 9
	and pc.Category_ID = 1
	and i.date between @begin_date and @end_date
	group by p.Name
	union all
	select
		 Item = 'Total'
		,Qty = ''
		,Amount = dbo.format#(sum(i.amt),'#.##') 
	from inventory i, Product_Packages pp, Product_Types pt, products p
	,Product_SubCategory ps, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and pt.Product_ID = p.Product_ID
	and p.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and i.tran_type_id = 9
	and pc.Category_ID = 1
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportInpatientMorbidityAndMortality =====

create proc sp_ReportInpatientMorbidityAndMortality
(@begin_date date, @end_date date)
as
begin
	declare 
		 @BeginDate date = @begin_date
		,@EndDate   date = @end_date

	declare @data Table
	(
		  AttendanceID	bigint primary key
		 ,PatientID		int		not null
		 ,Gender		varchar(10) not null
		 ,AgeInDays		int not null default(0)
		 ,AgeInMonths	int not null default(0)
		 ,AgeInYears	int not null default(0)
		 ,AgeCode		char(1) not null default('')
		 ,Insured		bit not null default(0)
		 ,FolderNo		nvarchar(16) not null
		 ,Address		nvarchar(500)  null
		 ,Occupation	nvarchar(256) null						
		 ,EduLevel		nvarchar(256) null
		 ,AdmissionDate date not null
		 ,DischargeDate date	 null
		 ,Speciality	nvarchar(256) null
		 ,OutCome		nvarchar(256) not null
		 ,PrincipalDiag nvarchar(256) null
		 ,AditionalDiag	nvarchar(512) null
		 ,Surgical		bit not null default(0)
	)

insert @data
	  (AttendanceID
	 ,PatientID
	 ,Gender
	 ,AgeInDays
	 ,AgeInMonths
	 ,AgeInYears	
	 ,Insured
	 ,FolderNo
	 ,Address
	 ,Occupation						
	 ,EduLevel
	 ,AdmissionDate
	 ,DischargeDate
	 ,Speciality
	 ,Outcome
	 ,PrincipalDiag
	 ,AditionalDiag
	 ,Surgical)
select
	  AttendanceID = a.Attendance_ID
	 ,PatientID		= a.Patient_ID
	 ,GenderID		= gd.Description
	 ,AgeInDays		= datediff(day,p.Birth_Dt, a.start_dt)
	 ,AgeInMonths	= datediff(month,p.Birth_Dt, a.start_dt)
	 ,AgeInYears	= datediff(year,p.Birth_Dt, a.start_dt)	
	 ,Insured		= case when Billing_Module_ID = 2 then 1 else 0 end
	 ,FolderNo		= p.Folder_No
	 ,Address		= p.address
	 ,Occupation	= (select n.Description from Occupation n where n.Occupation_ID = f.Occupation_ID )						
	 ,EduLevel		 = (select e.description from Education_Level e where e.Education_Level_ID = f.Education_Level_ID)
	 ,AdmissionDate	= a.Start_Dt
	 ,DischargeDate	= a.End_Dt
	 ,Speciality	= ''
	 ,Outcome		= (select c.description from Outcome c where c.Outcome_ID = a.Outcome_ID)
	 ,PrincipalDiag = (select top 1 upper(dl.Name)
						from Attendance_Diagnosis d, Diagnosis_List dl 
						where d.Diagnosis_ID = dl.Diagnosis_ID
						and d.Attendance_ID = a.Attendance_ID
						order by d.ID)
	 ,AditionalDiag	= (select top 1 upper(dl.Name)
						from Attendance_Diagnosis d, Diagnosis_List dl 
						where d.Diagnosis_ID = dl.Diagnosis_ID
						and d.Attendance_ID = a.Attendance_ID
						and d.ID not in (select min(ID) from Attendance_Diagnosis zd where zd.Attendance_ID = a.Attendance_ID)
						order by d.ID)
	 ,Surgical		= (select convert(bit,count(1)) from Attendance_Service v, Service_List s, Service_Category g
						where v.Attendance_ID = a.Attendance_ID and v.Service_ID = s.Service_ID and s.Category_ID = 3)
from Attendance a, Patients p, Patient_Other_Info f, Gender gd
where a.Patient_ID = p.patient_id
and p.Patient_ID = f.Patient_ID
and p.Gender_ID = gd.Gender_ID
and a.Attendance_ID in (select attendance_id from outcome_log where outcome_id in(2,3))
and a.Start_Dt between @BeginDate and @EndDate

update @data set AgeCode = 'D' where AgeCode = '' and AgeInDays <= 29
update @data set AgeCode = 'M' where AgeCode = '' and AgeInMonths <= 12
update @data set AgeCode = 'Y' where AgeCode = ''

select
	  SN = row_number() over(order by d.AttendanceID)
	 ,PatientNumber = d.FolderNo
	 ,[Address] = d.[Address]
	 ,Age = (case AgeCode  
			when 'D' then convert(varchar(5), AgeInDays) + ' days'
			when 'M' then convert(varchar(5), AgeInMonths) + ' months'
			when 'Y' then convert(varchar(5), AgeInYears) + ' yrs'
			end)
	,Sex = d.Gender
	,Occupation = d.Occupation
	,EducationLevel = d.EduLevel
	,DateOfAdmission = d.AdmissionDate
	,DateOfDischarge =  d.DischargeDate
	,Speciality
	,OutcomeOfAdmission = d.OutCome
	,PrincipalDiagnosis = d.PrincipalDiag
	,AditionalDiagnosis = d.AditionalDiag
	,SurgicalProcedure = case when d.Surgical = 1 then 'Yes' else 'No' end
	,NHIS = case when d.Insured = 1 then 'Yes' else  'No' end
 from @data d
 end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportMCH01Antenatal =====

-------------------------------------------------------------------- Antenatal -----------------------------------
create proc sp_ReportMCH01Antenatal
(
 @begin_date	date
,@end_date		date
)
as
begin
	;with vis as(
	select
		BookingID, Vol = count(1)
	from mch.AntenatalRecordTable 
	where convert(date, Date) between @begin_date and @end_date
	group by BookingID
	),
	tds as(
		select
			t.BookingID
		from mch.TetanusDiphImmunizeSchedTable t, mch.SupportingTable s
		where t.TetanusDiphDose = s.Support
		and s.Description in ('Tetanus-diphtheria 2')
		and convert(date,t.DateGiven ) between @begin_date and @end_date
	),
	Ipt as (select 
		BookingID,s.Description
	from mch.IPTpForMalariaTable i, mch.SupportingTable s
	where i.IPTp = s.Support
	and convert(date,i.DateGiven) between @begin_date and @end_date
	),
	ifa as(
	select
		BookingID, DaysIFASupplied
	from mch.AntenatalRecordTable 
	where convert(date, Date) between @begin_date and @end_date
	),
	bok as(
	select
		BookingID,DurationOfPreg 
	from mch.BookingTable 
	where convert(date, DateOfIssue) between @begin_date and @end_date
	),
	 anc as(
		select
		  Registrants = (select count(1) from mch.BookingTable where convert(date, DateOfIssue) between @begin_date and @end_date and BookingType = 1)
		 ,Atts = (select count(1) from mch.BookingTable where convert(date, DateOfIssue) between @begin_date and @end_date)
		 ,[4Visits] = (select count(1) from vis where Vol = 4)
		 ,[8Visits] =  (select count(1) from vis where Vol = 8)
		 ,[TD2+] = (select count(1) from tds)
		 ,[Mom<150cm] = (select count(1) from mch.BookingTable b, mch.CurrentPregnancyTable c 
						where b.BookingID = c.BookingID 
						and  convert(date, b.DateOfIssue) between @begin_date and @end_date 
						and c.HeightCM < 150)
		 ,PregSeenAt36Wks = 0
		 ,IPT1 = (select count(1) from Ipt where Description = 'IPT 1')
		 ,IPT2 = (select count(1) from Ipt where Description = 'IPT 2')
		 ,IPT3 = (select count(1) from Ipt where Description = 'IPT 3')
		 ,IPT4 = (select count(1) from Ipt where Description = 'IPT 4')
		 ,IPT5 = (select count(1) from Ipt where Description = 'IPT 5')
		 ,WithReaction = 0
		 ,IFA3times = (select count(1) from ifa where DaysIFASupplied = 3)
		 ,IFA6times = (select count(1) from ifa where DaysIFASupplied = 6)
		 ,[1stTrimester] = (select count(1) from bok where DurationOfPreg = 1)
		 ,[2ndTrimester] = (select count(1) from bok where DurationOfPreg = 2)
		 ,[3rdTrimester] = (select count(1) from bok where DurationOfPreg = 3)
	)
	select * from anc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportMCH02AgeOfMomAtRegistration =====

------------------------------------------------ Age of Mother at Registration --------------------------------------
create proc sp_ReportMCH02AgeOfMomAtRegistration
(
 @begin_date	date
,@end_date		date
)
as
begin
	;with reg as(
	select
		BookingID, Age = datediff(year,DateOfBirth,DateOfIssue)
	from mch.BookingTable
	where convert(date, DateOfIssue) between @begin_date and @end_date
	),
	bth as(
	select
		BookingID, Births
	from mch.BookingTable
	where convert(date, DateOfIssue) between @begin_date and @end_date
	),
	inv as(
	select 
		BookingID,Results
	from mch.InvestigationsView
	where convert(date, date) between @begin_date and @end_date
	and Test = 'VDRL/Syphilis'
	),
	anc as(
	select
		 [10-14]	= (select count(1) from reg where Age between 10 and 14)
		,[15-19]	= (select count(1) from reg where Age between 15 and 19)
		,[20-24]	= (select count(1) from reg where Age between 20 and 24)
		,[25-29]	= (select count(1) from reg where Age between 25 and 29)
		,[30-34]	= (select count(1) from reg where Age between 30 and 34)
		,[>35]		= (select count(1) from reg where Age >= 35)
		,[0]		= (select count(1) from bth where Births = 0)
		,[1-2]		= (select count(1) from bth where Births between 1 and 2)
		,[3-4]		= (select count(1) from bth where Births between 3 and 4)
		,[5+]		= (select count(1) from bth where Births >= 5)
		,[SyphTested] = (select count(1) from inv)
		,[SyphPositive] = (select count(1) from inv where Results = 'Positive')
		,[SyphTreatd] = 0
		,[TBTested] = 0
		,[TBPositive] = 0
		,[TBTreated] = 0
		,[ITNDistributed] = (select count(1) from mch.OtherSchedulesTable where convert(date, LLNDateSupplied) between @begin_date and @end_date)
	)
	select * from anc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportMCH03AnaemiaAtRegistAnd36Weeks =====

------------------------------------------------Anaemia at Registration and 36 weeks----------------------------------------------
create proc sp_ReportMCH03AnaemiaAtRegistAnd36Weeks
(
 @begin_date	date
,@end_date		date
)
as
begin
	;with 
	inf as(
	select 
		 BookingID = b.BookingID
		,Test = case when Test = 'Hb* (first visit)' then 1 else 2 end
		,Result = case when Results is null then 0 else mch.fnGetNumbersOnly(Results) end
		,Births = b.Births
	from mch.InvestigationsView i, mch.BookingTable b
	where i.BookingID = b.BookingID
	and convert(date, i.date) between @begin_date and @end_date
	and i.Test  in ('Hb* (first visit)', 'Repeat Hb*(at 36 weeks)')
	),
	hiv as(
	select 
		 BookingID = b.BookingID
		,Result = results
		,Births = b.Births
		,Repeated = case when i.Test = 'HIV Antibody' then 0 else 1 end
	from mch.InvestigationsView i, mch.BookingTable b
	where i.BookingID = b.BookingID
	and convert(date, i.date) between @begin_date and @end_date
	and i.Test  in ('HIV Antibody', 'Repeat HIV Antibody')
	),
	anc as (
	 select
		 [HBReg] = (select count(1) from inf where Test = 1)
		,[HBReg<11gm]  = (select count(1) from inf where Result < 11 and Test = 1)
		,[HBReg<7gm]  = (select count(1) from inf where Result < 7 and Test = 1)
		,[HB36Wk] = (select count(1) from inf where Test = 2)
		,[HB36Wk<11gm]  = (select count(1) from inf where Result < 11 and Test = 2)
		,[HB36Wk<7gm]  = (select count(1) from inf where Result < 7 and Test = 2)
		,[PrimHB36Wk] = (select count(1) from inf where Test = 2 and Births = 0)
		,[PrimHB36Wk<7gm]  = (select count(1) from inf where Result < 7 and Test = 2 and Births = 0)
		,[HIVBfPrg] = (select count(1) from hiv where Result = 'Positive')
		,[ARVBfPrg] = 0
		,[HIVBfPrgTrt] = 0
		,[IniTest] = (select count(1) from hiv)
		,[HIVTest+VE] = (select count(1) from hiv where Result = 'Positive' and Repeated = 0)
		,[HIVTest-VE34Wk] = (select count(1) from hiv where Result = 'Negative' and Repeated = 1)
		,[HIVTest+VE34Wk] = (select count(1) from hiv where Result = 'Positive' and Repeated = 1)
		,[E+G] = (select count(1) from hiv where Result = 'Positive')
		,[PutOnARV] = 0
		,[PutOnProph] = 0
		,[TotalOnARV] = 0
	)
	select * from anc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportMCH04Deliveries =====

-------------------------------Deliveries-------------------------------------
create proc sp_ReportMCH04Deliveries
(
 @begin_date	date
,@end_date		date
)
as
begin
	;with dat as(
	 select
		 BookingID = B.BookingID
		,Age = datediff(year,b.DateOfBirth,c.DateOfDelivery)
		,BreastFeedIn30Min = c.DidBreastFeed30MinAfterDel
		,ChloTetraforEyeYN
		,ChordCareYN
		,ChordCareWithMethSp = 'N'
		,BreastMilkInitYN
		,BabyWeightKg = d.BabyWeightKg
		,DeliveryOutcome = r.Name
		,GenderOfBaby
		,MomBirths = b.Births
	 from mch.BookingTable b, mch.DeliveryOutcomeTable c, mch.DischargeSummaryTable s
	 , mch.BabyConditionAtBirthTable d, mch.SupportingTable r
	 where b.BookingID = c.BookingID
	 and c.BookingID = s.BookingID
	 and s.BookingID = d.BookingID
	 and d.DeliveryOutcome = r.Support
	 and convert(date, c.DateOfDelivery) between @begin_date and @end_date
	),
	del as (
		select
		 [10-14] = (select count(1) from dat where Age between 10 and 14)
		,[15-19] = (select count(1) from dat where Age between 15 and 19)
		,[20-24] = (select count(1) from dat where Age between 20 and 24)
		,[25-29] = (select count(1) from dat where Age between 25 and 29)
		,[30-34] = (select count(1) from dat where Age between 30 and 34)
		,[>35] = (select count(1) from dat where Age > 34)
		,[BreastFeed30]  = (select count(1) from dat where BreastFeedIn30Min = 'Y')
		,[ChloTetra]  = (select count(1) from dat where ChloTetraforEyeYN = 'Y')
		,[Chlohexidine] = 0
		,[ChordCareSprt] = (select count(1) from dat where ChordCareYN = 'Y' )
		,[BreastFeedAtDisch] = (select count(1) from dat where BreastMilkInitYN = 'Y' )
		,[PrimBelow2.5KG] = (select count(1) from dat where BabyWeightKg < 2.5 and MomBirths = 0 )
		,[MultBelow2.5KG] = (select count(1) from dat where BabyWeightKg < 2.5 and MomBirths > 0 )
		,[TotalBelow2.5KG] = (select count(1) from dat where BabyWeightKg < 2.5)
		,[LiveBirthPrimM] = (select count(1) from dat where MomBirths = 0 and DeliveryOutcome = 'LiveBirth' and GenderOfBaby = 'M' )
		,[LiveBirthPrimF] = (select count(1) from dat where MomBirths = 0 and DeliveryOutcome = 'LiveBirth' and GenderOfBaby = 'F' )
		,[PrimStilBirth] = (select count(1) from dat where MomBirths = 0 and DeliveryOutcome = 'StillBirth')
	)
	select * from del
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportMCH05OutcomeOfDelivery =====

----------------------Outcome of Delivery / Number of Babies
create proc sp_ReportMCH05OutcomeOfDelivery
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	;with dat as(
	 select
		 BookingID = B.BookingID
		,NoOfBabies = r.Name
		,BabyCount	= case r.Name when 'Single' then 1 
								when 'Twins' then 2 
								when 'Triplet' then 3 
								else NumberOfBabiesOther end
	 from mch.BookingTable b, mch.DeliveryOutcomeTable c, mch.DischargeSummaryTable s
	 , mch.BabyConditionAtBirthTable d, mch.SupportingTable r
	 where b.BookingID = c.BookingID
	 and c.BookingID = s.BookingID
	 and s.BookingID = d.BookingID
	 and d.NumberOfBabie = r.Support
	 and convert(date, c.DateOfDelivery) between @begin_date and @end_date
	),
	sms as (
	select
		 Outcome = s.Description
		,Mothers = (select count(1) from dat where NoOfBabies = s.Name)
		,Children = isnull((select sum(BabyCount) from dat where NoOfBabies = s.Name),0)
		,SortOrder = s.Support
	from mch.SupportingTable s, mch.SupportingTypeTable t
	where s.SupportType = t.SupportType
	and t.Name = 'NumberOfBabies'
	union all 
	select
		Outcome = 'Total'
		,Mothers = (select count(1) from dat)
		,Children = isnull((select sum(BabyCount) from dat),0)
		,SortOrder = 1000
	)
	select
	Outcome,Mothers,Children
	from sms
	order by SortOrder
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportMCH06TypeOfDelivery =====

----------------------Type of Delivery
create proc sp_ReportMCH06TypeOfDelivery
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	;with dat as(
	 select
		 BookingID = B.BookingID
		,TypeOfDelivery = r.Name
	 from mch.BookingTable b, mch.DeliveryOutcomeTable c, mch.DischargeSummaryTable s
	 , mch.BabyConditionAtBirthTable d, mch.SupportingTable r
	 where b.BookingID = c.BookingID
	 and c.BookingID = s.BookingID
	 and s.BookingID = d.BookingID
	 and c.TypeOfDelivery = r.Support
	 and convert(date, c.DateOfDelivery) between @begin_date and @end_date
	),
	sms as (
	select
		 TypeOfDelivery = s.Description
		,Volume = (select count(1) from dat where TypeOfDelivery = s.Name)
		,SortOrder = s.Support
	from mch.SupportingTable s, mch.SupportingTypeTable t
	where s.SupportType = t.SupportType
	and t.Name = 'TypeOfDelivery'
	union all 
	select
		TypeOfDelivery = 'Total'
		,Volume = (select count(1) from dat)
		,SortOrder = 1000
	)
	select
	TypeOfDelivery,Volume
	from sms
	order by SortOrder
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportMCH07SiteOfDelivery =====

----------------------Site of Delivery
create proc sp_ReportMCH07SiteOfDelivery
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	;with dat as(
	 select
		 BookingID = B.BookingID
		,SiteOfDelivery = r.Name
	 from mch.BookingTable b, mch.DeliveryOutcomeTable c, mch.DischargeSummaryTable s
	 , mch.BabyConditionAtBirthTable d, mch.SupportingTable r
	 where b.BookingID = c.BookingID
	 and c.BookingID = s.BookingID
	 and s.BookingID = d.BookingID
	 and c.PlaceOfDelivery = r.Support
	 and convert(date, c.DateOfDelivery) between @begin_date and @end_date
	),
	sms as (
	select
		 SiteOfDelivery = s.Description
		,Volume = (select count(1) from dat where SiteOfDelivery = s.Name)
		,SortOrder = s.Support
	from mch.SupportingTable s, mch.SupportingTypeTable t
	where s.SupportType = t.SupportType
	and t.Name = 'PlaceOfDelivery'
	union all 
	select
		SiteOfDelivery = 'Total'
		,Volume = (select count(1) from dat)
		,SortOrder = 1000
	)
	select
		SiteOfDelivery,Volume
	from sms
	order by SortOrder
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportMCH08RegistrantsForPNC =====

----------------------Registrants for Postnatal Care
create proc sp_ReportMCH08RegistrantsForPNC
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	;with dat as(
	select
		p.BookingID, s.Name
	from mch.PlannedDatesForPNCTable p, mch.SupportingTable s
	where p.PlannedDateType = s.Support
	and convert(date, p.PlannedDate) between @begin_date and @end_date
	)
	select
		 PNC1 = (select count(1) from dat where Name = 'PNC1')
		,PNC2 = (select count(1) from dat where Name = 'PNC2')
		,PNC3 = (select count(1) from dat where Name = 'PNC3')
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportMCH09AgeGroupOfPNCRegistrants =====

----------------------Age Group of Postnatal Registrants
create proc sp_ReportMCH09AgeGroupOfPNCRegistrants
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	;with dat as(
		select
			p.BookingID, Age = datediff(year,b.DateOfBirth,p.PlannedDate)
		from mch.PlannedDatesForPNCTable p, mch.BookingTable b
		where p.BookingID = b.BookingID
		and convert(date, p.PlannedDate) between @begin_date and @end_date
	)
	select
		 [10-14] = (select count(1) from dat where Age between 10 and 14)
		,[15-19] = (select count(1) from dat where Age between 15 and 19)
		,[20-24] = (select count(1) from dat where Age between 20 and 24)
		,[25-29] = (select count(1) from dat where Age between 25 and 29)
		,[30-34] = (select count(1) from dat where Age between 30 and 34)
		,[>35] = (select count(1) from dat where Age > 34)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportMCH10OtherPostnatal =====

----------------------Other PNC Reports
create proc sp_ReportMCH10OtherPostnatal
(
	 @begin_date	date
	,@end_date		date
)
as
begin
	 ;with dat as(
	select
		BookingID
	from mch.DeliveryOutcomeTable
	where convert(date, DateOfDelivery) between @begin_date and @end_date
	)
	select
		 [PostPatumFPAcp] = 0
		,[MomBabyBreastfeed] = (select count(1) from dat)
		,[NoWithIFAGiven] = (select count(1) from dat)
	from dat
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ReportPhysicianPatientSeen =====

create proc sp_ReportPhysicianPatientSeen
(
	 @begin_date	date
	,@end_date		date
)
as
begin

	declare @Data table(Physician sysname, AttendanceID numeric(38), ID bigint identity primary key)
	declare @Display table(ID int identity primary key,Physician sysname, Vol int)
	declare @Show table(ID int identity primary key,Physician sysname, PatientSeen nvarchar(50))
	
	insert into @Data(Physician, AttendanceID)
	select
		 Physician = Create_By
		,AttendanceID = max(Attendance_ID)
	from attendance_diagnosis
	where Diagnosis_Dt between @begin_date and @end_date
	group by Create_By,Attendance_ID
	
	insert into @Display(Physician,Vol)
	select
		Physician, PatientSeen = count(1)
	from @Data
	group by Physician
	
	insert into @Show(Physician,PatientSeen)
	select
		 Physician
		,PatientSeen = dbo.format#(Vol,'#')
	from @Display order by Vol desc
	
	insert into @Show(Physician,PatientSeen) values ('','')
	
	insert into @Show(Physician,PatientSeen)
	select
	Physician = '*** Total ***', PatientSeen = dbo.format#(count(1),'#')
	from @Data
	
	select
		physician, PatientSeen
	from @Show
			
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_reports_list =====

CREATE proc sp_reports_list
as
begin
	
	with hierarchy as
	(
	 select
		 report_id  = r.report_id
		,name = r.name
		,description = r.description
		,commandtext = r.commandtext
		,parent_id	= isnull(r.parent_id,0)
		,SortNo		= r.SortNo
		,leveldepth	= convert(int,0)
	 from reports r
	 where r.parent_id is null
	 union all
	 	 select
		 report_id  = r.report_id
		,name = r.name
		,description = r.description
		,commandtext = r.commandtext
		,parent_id	= r.parent_id
		,SortNo		= r.SortNo
		,level		= convert(int, h.leveldepth + 1)
	 from reports r, hierarchy h
	 where r.parent_id = h.report_id 
	 )
	 select * from hierarchy
	 order by leveldepth desc,SortNo, name asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_request_process_all =====
create proc sp_request_process_all
as
begin
	declare @request_id bigint, @count int = 0
	declare @tbl table(request_id bigint not null primary key)

	select 
		@count = count(1)
	from requests
	where status_id = 1
	and request_id not in (select request_id from request_processed)

	if (@count = 0)
	begin
		return 0
	end
	
		insert into @tbl(request_id)
		select 
			request_id
		from requests
		where status_id = 1
		and request_id not in (select request_id from request_processed)

	select 
		@count  = count(1)
	from @tbl

	while @count > 0
	begin
		select 
			@request_id = min(request_id)
		from @tbl

		exec sp_inventory_request_process @request_id = @request_id

		delete from @tbl where request_id = @request_id

		select 
			@count  = count(1)
		from @tbl

	end

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_RevokeUserPermit =====

create proc sp_RevokeUserPermit
(@Username		sysname
,@MenuID		int
,@AccessType	char(1) = ''
,@ErrorNumber	int		= 0  out
,@ErrorMessage  sysname = '' out)
as
begin
	declare @hasaccess bit = 0

			select
				 @hasaccess  =  (case @AccessType 
								when 'V' then dbo.fn_has_menu_permit(@MenuID, @username,'View')
								when 'U' then  dbo.fn_has_menu_permit(@MenuID, @username,'Update')
								end)
				,@ErrorMessage = ''
				,@ErrorNumber = 0

	begin try
		if (@AccessType = 'V')
		begin
			if(@hasaccess = 1)
			begin
				delete from app_menu_users 
				where menu_id = @MenuID
				and name = @username
			end
		end

		if (@AccessType = 'U')
		begin
			if(@hasaccess = 1)
			begin
				update app_menu_users set
					allow_update = 0
				where menu_id = @MenuID
				and name = @username
			end
		end
	end try
	begin catch
		select 
			 @ErrorMessage = error_message()
			,@ErrorNumber = error_number()
	end catch
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ROAList =====
create proc sp_ROAList
as
begin
	select
		 ROAID
		,Description
	from ROATable
	order by 1
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_rooms_add =====
CREATE proc sp_rooms_add
(@ward_id int, @room_no varchar(20)
,@description varchar(300) = '', @error_number int = 0  out, @error_message sysname= '' out)
as
begin
	declare @branch_id int = dbo.my_branch_id()

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		insert into rooms(ward_id,room_no,description, remarks) values (@ward_id, @room_no, @description, @description)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_rooms_delete =====

create proc sp_rooms_delete
(@room_id int, @error_number int = 0  out, @error_message sysname= '' out)
as
begin
	declare @branch_id int = dbo.my_branch_id()

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		delete from rooms
		where room_id = @room_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_rooms_update =====

create proc sp_rooms_update
(@room_id int, @ward_id int, @room_no varchar(20),@description varchar(300) = ''
, @error_number int = 0  out, @error_message sysname= '' out)
as
begin
	declare @branch_id int = dbo.my_branch_id()

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update rooms set 
			 room_no = @room_no
			,ward_id = @ward_id
			,description = @description
		where room_id = @room_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_rooms_view =====
CREATE proc sp_rooms_view
(@ward_id int, @search varchar(50) = '')
as
begin
	select
		 room_id = r.room_id
		,Description = convert(varchar(100), 'Beds In ' + w.name + ', ' +  r.room_no)
		,RoomNo = r.room_no
		,Beds	= (select 
					dbo.Format_Qty(count(1))
				  from beds b
				  where b.room_id = r.room_id)
		,EmptyBeds = (select 
						dbo.Format_Qty(count(1))
					  from beds b, bed_status s
					  where b.status_id = s.status_id
					  and s.allow_use = 1
					  and b.room_id = r.room_id)
		,btnRates = convert(varchar(50),'Rates')
		,btnDelete = convert(varchar(50),'Delete')
	from rooms r, wards w
	where r.ward_id = w.ward_id
	and w.ward_id = @ward_id
	and r.room_no like '%' + @search + '%'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_RouteOfAdminList =====
create proc sp_RouteOfAdminList
as
begin
	select
		 RouteOfAdminID
		,Description
	from RouteOfAdminTable
	order by 1
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Sch_Request =====

create proc sp_Sch_Request
(@RequestID numeric(38))
as
begin
	declare @Freq int

	select 
		@Freq = Frequency 
	from attendance_product_requests
	where request_id = @RequestID

	if(@Freq = 0)
	begin
		exec sp_Sch_Request_Start @RequestID
	end

	if(@Freq = 1)
	begin
		exec sp_Sch_Request_Daily @RequestID
	end

	if(@Freq = 2)
	begin
		exec sp_Sch_Request_BD @RequestID
	end

	if(@Freq = 3)
	begin
		exec sp_Sch_Request_TDS @RequestID
	end

	if(@Freq = 4)
	begin
		exec sp_Sch_Request_TDS @RequestID
	end

	if(@Freq = 5)
	begin
		exec sp_Sch_Request_24HR @RequestID
	end

	if(@Freq = 6)
	begin
		exec sp_Sch_Request_01224HR @RequestID
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Sch_Request_01224HR =====
create proc sp_Sch_Request_01224HR
(@RequestID numeric(38))
as
begin
	declare @days int = 0, @AdminDate datetime

	update attendance_product_requests set
		Days = 1
	where request_id = @RequestID
	and Days = 0

	select 
		@days = Days, @AdminDate = effectdate
	from attendance_product_requests
	where request_id = @RequestID

	delete from attendance_drug_admin where ScheduleID in (select isnull(ScheduleID,0) from DosageScheduleTable where RequestID = @RequestID)
	delete from DosageScheduleTable where RequestID = @RequestID

	insert DosageScheduleTable(RequestID,AdminDate,AdminUser)
	select	request_id,@AdminDate,AdminUser = dbo.FnGetRoosterStaffLoginID(0,@AdminDate)
	from attendance_product_requests
	where request_id = @RequestID


	select @AdminDate =  dateadd(hour,12,@AdminDate)
	insert DosageScheduleTable(RequestID,AdminDate,AdminUser)
	select	request_id,@AdminDate,AdminUser = dbo.FnGetRoosterStaffLoginID(0,@AdminDate)
	from attendance_product_requests
	where request_id = @RequestID

	select @AdminDate =  dateadd(hour,12,@AdminDate)
	insert DosageScheduleTable(RequestID,AdminDate,AdminUser)
	select	request_id,@AdminDate,AdminUser = dbo.FnGetRoosterStaffLoginID(0,@AdminDate)
	from attendance_product_requests
	where request_id = @RequestID

	update attendance_product_requests set
		EndingDate = @AdminDate
	where request_id = @RequestID

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Sch_Request_24HR =====

create proc sp_Sch_Request_24HR
(@RequestID numeric(38))
as
begin
	declare @days int = 0, @AdminDate datetime, @Occur int

	update attendance_product_requests set
		Days = 1
	where request_id = @RequestID
	and Days = 0

	select 
		@days = Days, @AdminDate = effectdate
	from attendance_product_requests
	where request_id = @RequestID

	select @Occur = @days * 24

	delete from attendance_drug_admin where ScheduleID in (select isnull(ScheduleID,0) from DosageScheduleTable where RequestID = @RequestID)
	delete from DosageScheduleTable where RequestID = @RequestID

	insert DosageScheduleTable(RequestID,AdminDate,AdminUser)
	select	request_id,@AdminDate,AdminUser = dbo.FnGetRoosterStaffLoginID(0,@AdminDate)
	from attendance_product_requests
	where request_id = @RequestID

	while @Occur != 0
	begin
		select @AdminDate = dateadd(hour,24,@AdminDate) , @Occur = @Occur - 24

		insert DosageScheduleTable(RequestID,AdminDate,AdminUser)
		select	request_id,@AdminDate,AdminUser = dbo.FnGetRoosterStaffLoginID(0,@AdminDate)
		from attendance_product_requests
		where request_id = @RequestID
	end

	update attendance_product_requests set
		EndingDate = @AdminDate
	where request_id = @RequestID

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Sch_Request_BD =====

create proc sp_Sch_Request_BD
(@RequestID numeric(38))
as
begin
	declare @days int = 0, @AdminDate datetime, @Occur int

	update attendance_product_requests set
		Days = 1
	where request_id = @RequestID
	and Days = 0

	select 
		@days = Days, @AdminDate = effectdate
	from attendance_product_requests
	where request_id = @RequestID

	select @Occur = @days * 24

	delete from attendance_drug_admin where ScheduleID in (select isnull(ScheduleID,0) from DosageScheduleTable where RequestID = @RequestID)
	delete from DosageScheduleTable where RequestID = @RequestID

	while @Occur != 0
	begin

		insert DosageScheduleTable(RequestID,AdminDate,AdminUser)
		select	request_id,@AdminDate,AdminUser = dbo.FnGetRoosterStaffLoginID(0,@AdminDate)
		from attendance_product_requests
		where request_id = @RequestID

		select @AdminDate = dateadd(hour,12,@AdminDate) , @Occur = @Occur - 12

	end

	update attendance_product_requests set
		EndingDate = @AdminDate
	where request_id = @RequestID

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Sch_Request_Daily =====

create proc sp_Sch_Request_Daily
(@RequestID numeric(38))
as
begin
	declare @days int = 0, @AdminDate datetime

	update attendance_product_requests set
		Days = 1
	where request_id = @RequestID
	and Days = 0

	select 
		@days = Days, @AdminDate = effectdate
	from attendance_product_requests
	where request_id = @RequestID

	delete from attendance_drug_admin where ScheduleID in (select isnull(ScheduleID,0) from DosageScheduleTable where RequestID = @RequestID)
	delete from DosageScheduleTable where RequestID = @RequestID

	insert DosageScheduleTable(RequestID,AdminDate,AdminUser)
	select	request_id, @AdminDate,AdminUser = dbo.FnGetRoosterStaffLoginID(0,@AdminDate)
	from attendance_product_requests
	where request_id = @RequestID

	while @days != 0
	begin
		select @AdminDate = dateadd(day,1,@AdminDate) 

		insert DosageScheduleTable(RequestID,AdminDate,AdminUser)
		select	request_id,@AdminDate,AdminUser = dbo.FnGetRoosterStaffLoginID(0,@AdminDate)
		from attendance_product_requests
		where request_id = @RequestID

		set @days = @days - 1
	end

	update attendance_product_requests set
		EndingDate = @AdminDate
	where request_id = @RequestID

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Sch_Request_QID =====

create proc sp_Sch_Request_QID
(@RequestID numeric(38))
as
begin
	declare @days int, @AdminDate datetime, @Occur int

	update attendance_product_requests set
		Days = 1
	where request_id = @RequestID
	and Days = 0

	select 
		@days = Days, @AdminDate = effectdate
	from attendance_product_requests
	where request_id = @RequestID

	select @Occur = @days * 24

	delete from attendance_drug_admin where ScheduleID in (select isnull(ScheduleID,0) from DosageScheduleTable where RequestID = @RequestID)
	delete from DosageScheduleTable where RequestID = @RequestID

	while @Occur != 0
	begin
		insert DosageScheduleTable(RequestID,AdminDate,AdminUser)
		select	request_id,@AdminDate,AdminUser = dbo.FnGetRoosterStaffLoginID(0,@AdminDate)
		from attendance_product_requests
		where request_id = @RequestID

		select @AdminDate = dateadd(hour,6,@AdminDate) , @Occur = @Occur - 6
	end

	update attendance_product_requests set
		EndingDate = @AdminDate
	where request_id = @RequestID

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Sch_Request_Start =====
create proc sp_Sch_Request_Start
(@RequestID numeric(38))
as
begin
	update attendance_product_requests set
		EndingDate = EffectDate
	where request_id = @RequestID

	delete from attendance_drug_admin where ScheduleID in (select isnull(ScheduleID,0) from DosageScheduleTable where RequestID = @RequestID)
	delete from DosageScheduleTable where RequestID = @RequestID

	insert DosageScheduleTable(RequestID,AdminDate,AdminUser)
	select	request_id,EffectDate,AdminUser = dbo.FnGetRoosterStaffLoginID(0,EffectDate)
	from attendance_product_requests
	where request_id = @RequestID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_Sch_Request_TDS =====

create proc sp_Sch_Request_TDS
(@RequestID numeric(38))
as
begin
	declare @days int, @AdminDate datetime, @Occur int

	update attendance_product_requests set
		Days = 1
	where request_id = @RequestID
	and Days = 0

	select 
		@days = Days, @AdminDate = effectdate
	from attendance_product_requests
	where request_id = @RequestID

	select @Occur = @days * 24

	delete from attendance_drug_admin where ScheduleID in (select ScheduleID from DosageScheduleTable where RequestID = @RequestID)
	delete from DosageScheduleTable where RequestID = @RequestID

	while @Occur != 0
	begin
		insert DosageScheduleTable(RequestID,AdminDate,AdminUser)
		select	request_id,@AdminDate,AdminUser = dbo.FnGetRoosterStaffLoginID(0,@AdminDate)
		from attendance_product_requests
		where request_id = @RequestID

		select @AdminDate = dateadd(hour,8,@AdminDate) , @Occur = @Occur - 8
	end

	update attendance_product_requests set
		EndingDate = @AdminDate
	where request_id = @RequestID

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_search_billing_modes =====

create proc sp_search_billing_modes
as
begin
	select
		 mode_id	= convert(smallint,0)
		,description = '< All Payment Modes >'
	union all
		select
		 mode_id	= m.Billing_Module_ID
		,description = m.name
	from Billing_Modules m
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_secure_menu_groups =====
create proc sp_secure_menu_groups
as
begin
	select
		 group_id	 = convert(int, 0)
		,description = convert(varchar(300), '< All Groups >')
	union all
	select
		 group_id	 = convert(int, g.Group_ID)
		,description = convert(varchar(300), g.Description)
	from App_Menu_Groups g
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_secure_update_user_access =====
create proc sp_secure_update_user_access
(@username		sysname
,@menu_id		int
,@access_type	char(1) = ''
,@error_number	int		= 0  out
,@error_message sysname = '' out)
as
begin
	declare @hasaccess bit = 0

			select
				 @hasaccess  =  (case @access_type 
								when 'V' then dbo.fn_has_menu_permit(@menu_id, @username,'View')
								when 'U' then  dbo.fn_has_menu_permit(@menu_id, @username,'Update')
								end)
				,@error_message = ''
				,@error_number = 0

	begin try
		if (@access_type = 'V')
		begin
			if(@hasaccess = 0)
			begin
				insert into app_menu_users(menu_id,name,allow_update) values
				(@menu_id,@username,0)
			end

			if(@hasaccess = 1)
			begin
				delete from app_menu_users 
				where menu_id = @menu_id
				and name = @username
			end
		end

		if (@access_type = 'U')
		begin
			if(@hasaccess = 0)
			begin
				update app_menu_users set
					allow_update = 1
				where menu_id = @menu_id
				and name = @username
			end

			if(@hasaccess = 1)
			begin
				update app_menu_users set
					allow_update = 0
				where menu_id = @menu_id
				and name = @username
			end
		end
	end try
	begin catch
		select 
			 @error_message = error_message()
			,@error_number = error_number()
	end catch
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_secure_user_permit_view =====
create proc sp_secure_user_permit_view
(@user_name sysname = null, @group_id int = 0, @search varchar(50) = '')
as
begin
	select
		 menu_id = m.menu_id
		,Description = m.description
		,AllowView  = dbo.fn_has_menu_permit(m.menu_id, @user_name,'View')
		,AllowModify = dbo.fn_has_menu_permit(m.menu_id, @user_name,'Update')
	from App_Menu m
	where (case @group_id when 0 then 0 else m.group_id end) = @group_id
	and m.Description like '%' + @search + '%'
	order by group_id, description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_secure_users_view =====
CREATE proc sp_secure_users_view
(@search varchar(50) = '')
as
begin
	select 
		 default_id
		,description = convert(varchar(300), d.SysUser_Name)
	from User_Defaults d
	where d.SysUser_Name like '%' + @search + '%'
	and d.SysUser_Name not like '%##%'
	order by d.SysUser_Name
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_service_delete =====
CREATE proc sp_service_delete
(@service_id int)
as
begin
	delete from Diagnosis_List where Service_ID = @service_id
	delete from Service_Tariff where service_id = @service_id
	delete from accreditor_service_exempts where service_id = @service_id
	delete from patient_startup_services where service_id = @service_id
	delete from service_list where service_id = @service_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_service_result_options_update =====

CREATE proc [dbo].[sp_service_result_options_update]
(
	 @description	varchar(300)
	,@error_number	int = 0			out
	,@error_message sysname = ''	out
)
as
begin

	declare @flag int = 0

	select 
		 @error_message = 'Successful !!'
		,@error_number = 0

	select 
		@flag = count(1)
	from service_result_options
	where description = @description
	
	if (@flag ! = 0)
	begin
		return 0
	end

	--begin try
	--	insert into service_result_options(description) 
	--		values (@description)
	--end try
	--begin catch
	--	select 
	--		 @error_number = error_number()
	--		,@error_message = error_message()
	--end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_service_result_options_update2 =====
create proc sp_service_result_options_update2
(
	 @description	varchar(300)
	,@TemplateID	int	= null
	,@error_number	int = 0			out
	,@error_message sysname = ''	out
)
as
begin

	declare @flag int = 0

	select 
		 @error_message = 'Successful !!'
		,@error_number = 0

	select 
		@flag = count(1)
	from service_result_options
	where description = @description
	and TemplateID = @TemplateID
	
	if (@flag ! = 0)
	begin
		return 0
	end

	begin try
		insert service_result_options(description, TemplateID) 
			values (@description, @TemplateID)
	end try
	begin catch
		select 
			 @error_number = error_number()
			,@error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_service_result_options_view =====
CREATE proc sp_service_result_options_view
as
begin
	select
		 option_id
		,description
	from service_result_options
	order by description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_service_result_options_view2 =====

create proc sp_service_result_options_view2
(@TemplateID int)
as
begin
	select
		 option_id
		,description
	from service_result_options
	where TemplateID = @TemplateID
	order by description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_service_result_templates_by_id =====
CREATE proc sp_service_result_templates_by_id
(@template_id int)
as
begin
	select
		 template_id	=  t.template_id
		,description	= t.description
		,service		= s.description
		,units			= 'Units: ' + isnull(t.units,'')
		,normal			= 'Normal: ' + isnull(t.normal,'')
	from service_result_templates t, Service_List s
	where t.service_id = s.service_id
	and t.template_id = @template_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ServiceCategoryList =====

CREATE proc sp_ServiceCategoryList
(@GroupID tinyint)
as
begin
	;with x as(
	select
		 CategoryID = c.Category_ID
		,Description = c.Description + ' ( ' + dbo.format#((select count(1) 
										from Service_List 
										where Category_ID = c.Category_ID
										and IsTopUp = 0 ),'#') + ' )'
		,IsTopUp = 0
		,Group_ID
	from Service_Category c)
	,y as(
	select
		 CategoryID = 100
		,Description = 'Drug/Service Top-Ups ( ' + dbo.format#((select count(1) 
										from Service_List 
										where IsTopUp = 1 ),'#') + ' )'
		,IsTopUp = 0
		,Group_ID = 5
	)
	,z as(
		select * from x 
		union all
		select * from y
	)
	select CategoryID,Description from z where Group_ID = @GroupID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ServiceCategoryView =====
create proc sp_ServiceCategoryView
as
begin
	select
		 CategoryID = Category_ID
		,Description = upper(Description)
	from Service_Category
	order by Description asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ServiceExemptManage =====
CREATE proc sp_ServiceExemptManage
(
	 @ServiceID		int
	,@BillingModule smallint
	,@Action		sysname	= 'TOG'
	,@ErrorNumber	int = 0			out
	,@ErrorMessage	sysname = ''	out
)
as
begin
	declare @IsExempt bit	
	select @ErrorNumber = 0, @ErrorMessage = 'Success', @IsExempt = dbo.FnIsServiceExempt(@ServiceID,@BillingModule)

	begin try
		if(@Action = 'TOG')
		begin
			if (@IsExempt = 0)
			begin
				insert Accreditor_Service_Exempts(effect_date,billing_module_id,service_id,status_id)
					select
					 effect_date		= convert(date, getdate())
					,billing_module_id	= @BillingModule
					,service_id			= @ServiceID
					,status_id			= 1
			end
			
			if @IsExempt = 1
			begin
				delete from Accreditor_Service_Exempts where service_id = @ServiceID and billing_module_id = @BillingModule
			end
		end
		
		if(@Action = 'ADD')
		begin
			if (@IsExempt = 0)
			begin
				insert Accreditor_Service_Exempts(effect_date,billing_module_id,service_id,status_id)
					select
					 effect_date		= convert(date, getdate())
					,billing_module_id	= @BillingModule
					,service_id			= @ServiceID
					,status_id			= 1
			end
		end
		
		if(@Action = 'DEL')
		begin		
			if (@IsExempt = 1)
			begin
				delete from Accreditor_Service_Exempts where service_id = @ServiceID and billing_module_id = @BillingModule
			end
		end
	end try
	begin catch
		select @ErrorNumber = -1, @ErrorMessage = error_message()
		return -1
	end catch
	
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ServiceGroupList =====

CREATE proc sp_ServiceGroupList
as
begin
	;with j as(
	select
		GroupID = g.Group_ID
		,Description = g.Name + ' ( ' + dbo.format#((select count(1) from Service_Category where Group_ID = g.group_id),'#') + ' )'
	from Service_Groups g
	where g.Group_ID not in (1,5)
	)
	,k as(
	select
		 GroupID = g.Group_ID
		,Description = g.Name + ' ( ' + dbo.format#(2,'#') + ' )'
	from Service_Groups g
	where g.Group_ID = 5
	)
	,jk as(
	select * from j
	union all
	select * from k
	)
	
	select * from  jk
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ServiceList =====

CREATE proc sp_ServiceList
(@CategoryID smallint, @Filter nvarchar(125) = '')
as
begin
	if(@CategoryID = 100)
	begin
	select top 50
			 NB = row_number() over (order by l.Service_ID)
			,Code = l.Code
			,Description = l.Description
			,CashOPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 1, convert(date,getdate())),'#.##')
			,CashIPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 4, convert(date,getdate())),'#.##')
			,NhisOPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 2, convert(date,getdate())),'#.##')
			,NhisIPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 5, convert(date,getdate())),'#.##')
			,[NhisOPD-Top] = dbo.format#(dbo.FnGetTopUpServiceAmount(l.Service_ID, 2),'#.##')
			,[NhisIPD-Top] = dbo.format#(dbo.FnGetTopUpServiceAmount(l.Service_ID, 5),'#.##')
			,NhisExempt	   = dbo.FnIsServiceExempt(l.Service_ID,2)
			,CorpOPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 7, convert(Date,getdate())),'#.##')
			,CorpIPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 8, convert(Date,getdate())),'#.##')
			,[CorpOPD-Top] = dbo.format#(dbo.FnGetTopUpServiceAmount(l.Service_ID, 7),'#.##')
			,[CorpIPD-Top] = dbo.format#(dbo.FnGetTopUpServiceAmount(l.Service_ID, 8),'#.##')
			,CorpExempt	   = dbo.FnIsServiceExempt(l.Service_ID,4)
			,Category	   = convert(varchar(50), 'Drug Top-Up')
			,ID = l.Service_ID
			,FinancialCategory = f.Description
		from Service_List l, FinancialCategoryTable f
		where l.FinancialCategoryID = f.CategoryID
		and l.IsTopUp = 1
		and (l.Code like '%' + @Filter + '%' or l.Description like '%' + @Filter + '%')
	end
		
	if(@CategoryID != 100)
	begin
	select
			 NB = row_number() over (order by c.category_ID)
			,Code = l.Code
			,Description = l.Description
			,CashOPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 1, convert(date,getdate())),'#.##')
			,CashIPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 4, convert(date,getdate())),'#.##')
			,NhisOPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 2, convert(date,getdate())),'#.##')
			,NhisIPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 5, convert(date,getdate())),'#.##')
			,[NhisOPD-Top] = dbo.format#(dbo.FnGetTopUpServiceAmount(l.Service_ID, 2),'#.##')
			,[NhisIPD-Top] = dbo.format#(dbo.FnGetTopUpServiceAmount(l.Service_ID, 5),'#.##')
			,NhisExempt	   = dbo.FnIsServiceExempt(l.Service_ID,2)
			,CorpOPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 7, convert(Date,getdate())),'#.##')
			,CorpIPD = dbo.format#(dbo.Date_Service_Cost(l.Service_ID, 8, convert(Date,getdate())),'#.##')
			,[CorpOPD-Top] = dbo.format#(dbo.FnGetTopUpServiceAmount(l.Service_ID, 7),'#.##')
			,[CorpIPD-Top] = dbo.format#(dbo.FnGetTopUpServiceAmount(l.Service_ID, 8),'#.##')
			,CorpExempt	   = dbo.FnIsServiceExempt(l.Service_ID,4)
			,Category = c.Description
			,ID = l.Service_ID
			,FinancialCategory = f.Description
		from Service_List l, Service_Category c, FinancialCategoryTable f
		where l.Category_ID = c.Category_ID
		and l.FinancialCategoryID = f.CategoryID
		and l.IsTopUp = 0
		and c.Category_ID = @CategoryID
		and (l.Code like '%' + @Filter + '%' or l.Description like '%' + @Filter + '%')
		order by c.Category_ID
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ServiceTariffUpdate =====
create proc sp_ServiceTariffUpdate
(
	 @ServiceID int
	,@TariffCodeID smallint
	,@EffectiveDate date
	,@Amount decimal(20,2)
	,@ErrorNumber int = 0 out
	,@ErrorMessage sysname = '' out
)
as
begin
	declare @Counter int, @TariffID bigint
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	
	select
		@Counter = count(1)
	from Service_Tariff
	where Service_ID = @ServiceID
	and Tariff_Code_ID = @TariffCodeID
	and Effective_Dt = @EffectiveDate
	and Branch_ID = 1
	
	if @Counter != 0
	begin
		begin try
			update Service_Tariff set
				Amt = @Amount
			where Service_ID = @ServiceID
			and Tariff_Code_ID = @TariffCodeID
			and Effective_Dt = @EffectiveDate
			and Branch_ID = 1
		end try
		begin catch
			select @ErrorNumber = -1, @ErrorMessage = error_message()
			return -1	
		end catch
		
		return 0
	end
	
		begin try
			insert Service_Tariff(Batch_ID,Tariff_Code_ID,Service_ID,Effective_Dt,Amt,Branch_ID)
			select
				 Batch_ID		= 1
				,Tariff_Code_ID = @TariffCodeID
				,Service_ID		= @ServiceID
				,Effective_Dt	= @EffectiveDate
				,Amt			= @Amount
				,Branch_ID		= 1
		end try
		begin catch
			select @ErrorNumber = -1, @ErrorMessage = error_message()
			return -1
		end catch
		
		return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_ServiceTopUpTariffUpdate =====

CREATE proc sp_ServiceTopUpTariffUpdate
(
	 @ServiceID int
	,@TariffCodeID smallint
	,@EffectiveDate date
	,@Amount decimal(20,2)
	,@ErrorNumber int = 0 out
	,@ErrorMessage sysname = '' out
)
as
begin
	declare @Counter int, @TariffID bigint, @TopUpServiceID int, @Flag bit
	,@NewID nvarchar(3)
	
	select 
		 @ErrorNumber = 0
		,@ErrorMessage = 'Success'
		,@Flag = dbo.FnHasTopUpService(@ServiceID)
		,@NewID = convert(nvarchar(3),convert(nvarchar(50),newid()))
	
	if(@Flag = 0)
	begin
		insert Service_List(Category_ID,Code,Description,IsTopUp,FinancialCategoryID)
		select
			 Category_ID = 15
			,Code = convert(varchar(10),'TP' + Code + @NewID)
			,Description = convert(varchar(200),'TOP-UP ' + Description + '-' + @NewID)
			,IsTopUp = 1
			,FinancialCategoryID = 12
		from Service_List
		where Service_ID = @ServiceID
		
		set @TopUpServiceID = scope_identity()
		
		insert AccreditorServiceTopUps(BillingModuleID,ServiceID,TopUpServiceID,Active,Description)
		select
			 BillingModuleID = 2
			,ServiceID = Service_ID
			,TopUpServiceID = @TopUpServiceID
			,Active = 1
			,Description = convert(varchar(512),Description + ' TOP-UP' + @NewID)
		from Service_List
		where Service_ID = @ServiceID
	end
	
	if(@Flag = 1)
	begin
		set @TopUpServiceID = dbo.FnGetTopUpServiceID(@ServiceID)
	end
	
	exec sp_ServiceTariffUpdate 
			 @ServiceID		= @TopUpServiceID
			,@TariffCodeID	= @TariffCodeID
			,@EffectiveDate = @EffectiveDate
			,@Amount		= @Amount
			,@ErrorNumber	= @ErrorNumber out
			,@ErrorMessage	= @ErrorMessage out
			
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_sliding_scales_view =====

create proc sp_sliding_scales_view
as
begin
	select
		ScaleId = scaling_id
	   ,Ranges = convert(varchar(20),min_range) + ' - ' +  convert(varchar(20),max_range)
	   ,Units = convert(varchar(20),units) + ' Units'
	from sliding_scales
	where min_range < 21.1
	union all
	select
		ScaleId = scaling_id
	   ,Ranges = '> 21.1'
	   ,Units = 'Call the Dr.'
	from sliding_scales
	where min_range > 18.1
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_specialties_view =====
create proc sp_specialties_view
as
begin
	select * from specialties
	order by description asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_spool_cash_drugs_issue =====

CREATE proc sp_spool_cash_drugs_issue
(@begin_date date, @end_dt date)
as
begin
	select
		 Issue_Dt	= dbo.format$(d.Issue_Dt,'dd/MM/yyyy')
		,Folder_No  = p.Folder_No
		,drug		= pt.Name
		,Qty		= d.Qty
		,Unitprice	= d.Unit_Amt
		,Total		= d.Gross_Amt
		,issued_by	= d.Create_By
		,Create_Dt	= dbo.format$(d.Create_Dt,'dd/MM/yyyy hh:mm tt')
	from Item_Tran_Details_2 d, Invoice_Items i
	,Product_Packages pp, Product_Types pt
	,Attendance a
	,Patients p
	where d.Invoice_Item_ID = i.Invoice_Item_ID
	and i.Product_Package_ID = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and d.Tran_Log_ID = a.Tran_Log_ID
	and a.Patient_ID = p.Patient_ID
	and a.Billing_Module_ID = 1
	and Issue_Dt between @begin_date and @end_dt
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_spool_cash_lab_services =====
CREATE proc sp_spool_cash_lab_services
(@begin_date date, @end_dt date)
as
begin
	select
		date			= dbo.format$( Service_Dt,'dd/MM/yyyy')
		,Folder_No		= p.Folder_No
		,Code			= l.Code
		,Description	= l.Description
		,Amt			= s.Amt
		,Create_By		= s.Create_By
		,Create_Dt		= dbo.format$(s.Create_Dt,'dd/MM/yyyy hh:mm tt')
	from Attendance_Service s
	,Attendance a
	,Service_List l
	,Patients p
	where s.Attendance_ID = a.Attendance_ID
	and s.Service_ID = l.Service_ID
	and a.Patient_ID = p.Patient_ID
	and a.payment_mode_id = 1
	and l.Category_ID = 4
	and s.Service_Dt between @begin_date and @end_dt
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_spool_other_issues =====

create proc sp_spool_other_issues
(@begin_date date, @end_dt date)
as
begin
	select
		date			= dbo.format$( Service_Dt,'dd/MM/yyyy')
		,Folder_No		= p.Folder_No
		,Code			= l.Code
		,Description	= l.Description
		,Amt			= s.Amt
		,Create_By		= s.Create_By
		,Create_Dt		= dbo.format$(s.Create_Dt,'dd/MM/yyyy hh:mm tt')
	from Attendance_Service s
	,Attendance a
	,Service_List l
	,Patients p
	where s.Attendance_ID = a.Attendance_ID
	and s.Service_ID = l.Service_ID
	and a.Patient_ID = p.Patient_ID
	and l.Category_ID = 15
	and s.Service_Dt between @begin_date and @end_dt
	order by s.Service_Dt, l.Service_ID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_sum_nhis_claim =====
/*
select * from nhis_claims
go
select * from nhis_claim_drugs
go
select * from nhis_claim_diagnosis
go
select * from nhis_claim_procedures
go
select * from nhis_claim_investigations
go
select * from nhis_claim_types
go
*/

CREATE proc sp_sum_nhis_claim
(@form_id bigint)
as
begin
	/* check if opd or ipd */
	declare 
		 @opd varchar(2), @ipd varchar(2), @io tinyint, @drugs_amt decimal(20,2)
		,@fopd_amt decimal(20,2),  @fopd_gdrg varchar(15)
		,@tdiag_amt decimal(20,2), @tdiag_gdrg varchar(15)
		,@tproc_amt decimal(20,2), @tproc_gdrg varchar(15)
		,@tinv_amt decimal(20,2),  @tinv_gdrg varchar(15)
		,@serv_amt decimal(20,2),  @serv_gdrg varchar(15)
		,@total_amt decimal(20,2), @opd_amt decimal(20,2), @ipd_amt decimal(20,2)
		
	select 
		@opd = isnull(opd,'0')
	   ,@ipd = isnull(ipd,'0')
	   ,@fopd_amt = isnull(opdtarrif,0)
	   ,@fopd_gdrg = isnull(opdgdrg,'')
	from nhis_claims
	where form_id = @form_id
	
	/* determine whether form is opd or ipd */
	if (@opd != @ipd)
	begin
		set @io = (case when @opd = '-1' and @ipd = '0' then 0 
					    when @opd = '0' and @ipd = '-1' then 1 end) 
	end
	
	/* correct form if opd and ipd are the same */
	if (@opd = @ipd)
	begin
		update nhis_claims
		set opd = '-1', ipd = '0'
		where form_id = @form_id
		
		set @io = 0
	end
	
	/* sum nhis_claim_drugs */
	select 
		@drugs_amt = isnull(SUM(totalcost),0) 
	from nhis_claim_drugs
	where form_id = @form_id

	/* sum nhis_claim_diagnosis */
	select top 1
		 @tdiag_amt = amount
		,@tdiag_gdrg = gdrg
	from nhis_claim_diagnosis
	where form_id = @form_id
	order by amount desc	
	
	select 
		 @tdiag_amt = ISNULL(@tdiag_amt,0)
		,@tdiag_gdrg = ISNULL(@tdiag_gdrg,'')

	
	/* sum nhis_claim_procedures */
	select top 1
		 @tproc_amt = amount
		,@tproc_gdrg = gdrg
	from nhis_claim_procedures
	where form_id = @form_id
	order by amount desc	
	
	select 
		 @tproc_amt = ISNULL(@tproc_amt,0)
		,@tproc_gdrg = ISNULL(@tproc_gdrg,'')


	/* sum nhis_claim_investigations */
	select top 1
		 @tinv_amt = amount
		,@tinv_gdrg = gdrg
	from nhis_claim_investigations
	where form_id = @form_id
	order by amount desc	
	
	select 
		 @tinv_amt = ISNULL(@tinv_amt,0)
		,@tinv_gdrg = ISNULL(@tinv_gdrg,'')	


	/* set total service cost  for opd */	
	if(@io = 0)
	begin
		select
			 @serv_amt = @fopd_amt
			,@serv_gdrg = @fopd_gdrg
	end
	
	
	/* set total service cost  for ipd */
	if(@io = 1)
	begin
		select top 1
			 @serv_gdrg = t.gdrg
			,@serv_amt = t.amt
				from(
				select
					 gdrg = @fopd_gdrg
					,amt = @fopd_amt
					union all
				select
					 gdrg = @tdiag_gdrg
					,amt = @tdiag_amt
					union all
				select
					 gdrg = @tproc_gdrg
					,amt = @tproc_amt
					) t
				order by t.amt desc
	end
	
	
	/* set total parameters */
	select 
		 @total_amt = @serv_amt + @drugs_amt
		,@opd_amt = (case @io when 0 then @serv_amt else 0 end)
		,@ipd_amt = (case @io when 1 then @serv_amt else 0 end)
	
	
	/* update claim totals */	
	update nhis_claims set 
		 tgdrg = @serv_gdrg
		,tipd = @ipd_amt
		,topd = @opd_amt
		,tinv = @tinv_amt
		,tpharm = @drugs_amt
		,ttotal = @total_amt
	where form_id = @form_id
	
end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_sweep_warehouse =====


CREATE proc [dbo].[sp_sweep_warehouse] 
(@warehouse_id int)
as
begin

	return 0

	insert into used_invoice_items(invoice_item_id, warehouse_id)
	select  
		 Invoice_Item_ID
		,@warehouse_id
	from invoice_items
	where dbo.fn_invoice_item_stock_qty(Invoice_Item_ID, @warehouse_id ) = 0
	and Invoice_Item_ID not in (select invoice_item_id from used_invoice_items where warehouse_id = @warehouse_id)

	delete from used_invoice_items
	where dbo.fn_invoice_item_stock_qty(Invoice_Item_ID, warehouse_id ) > 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_SwitchBed =====

create proc sp_SwitchBed
(@BedIDX int, @BedIDY int, @ErrorNumber int = 0 out, @ErrorMessage sysname = '' out)
as
begin
	declare @AttendanceIDX bigint, @AttendanceIDY bigint, @OccupiedX bit, @OccupiedY bit
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	select @AttendanceIDX = AttendanceID, @OccupiedX = Occupied from WardBedsTable where BedID = @BedIDX
	select @AttendanceIDY = AttendanceID, @OccupiedY = Occupied  from WardBedsTable where BedID = @BedIDY

	if(@OccupiedX = 0)
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'First Bed is Empty, Please Occupy First Bed !!'
		return -1
	end

	if(@OccupiedY = 0)
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'Second Bed is Empty, Please Occupy Second Bed !!'
		return -1
	end
	
	exec sp_EmptyBed @BedIDX, @ErrorNumber out, @ErrorMessage out
	
	if(@ErrorNumber != 0)
	begin
		return -1
	end
	
	exec sp_EmptyBed @BedIDY, @ErrorNumber out, @ErrorMessage out

	if(@ErrorNumber != 0)
	begin
		return -1
	end
	
	exec sp_AssignBed @BedIDX, @AttendanceIDY, @ErrorNumber out, @ErrorMessage out
	
	if(@ErrorNumber != 0)
	begin
		return -1
	end
	
	exec sp_AssignBed @BedIDY, @AttendanceIDX, @ErrorNumber out, @ErrorMessage out

	if(@ErrorNumber != 0)
	begin
		return -1
	end
	
	return 0		
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_symptoms_add =====

create proc sp_symptoms_add
(@description varchar(300), @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		insert into symptoms(description) values (@description)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_symptoms_delete =====

create proc sp_symptoms_delete
(@symptom_id int, @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		delete from symptoms where symptom_id = @symptom_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_symptoms_update =====

create proc sp_symptoms_update
(@symptom_id int, @description varchar(300), @error_number int = 0  out, @error_message sysname= '' out)
as
begin

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update symptoms set description = @description where symptom_id = @symptom_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_symptoms_view =====

create proc sp_symptoms_view
(@search varchar(100) = '')
as
begin
	select
		 symptom_id
		,description
		,btnModify = convert(varchar(50),'Modify')
		,btnDelete = convert(varchar(50),'Delete')
	from symptoms
	where description like '%' + @search + '%'
	order by description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_sync_system =====

create proc sp_sync_system
as
begin

	declare 
		 @sql		nvarchar(500) 
		,@loginname	nvarchar(200) 
		,@count		int = 0

	declare 
		 @tbl table(loginname sysname not null primary key)

	insert into @tbl(loginname)
		select 
			loginname 
		from master.dbo.syslogins
		where loginname not in
		(
			select name from HospitalBooks.dbo.sysusers
		)

	select 
		@count = count(1)
	from @tbl 

	while @count > 0
	begin
		select top 1
			@loginname = loginname
		from @tbl 

		set @sql = 'CREATE USER [' + @loginname + '] FOR LOGIN [' + @loginname +']'
			exec sp_executesql @sql
		delete from @tbl  where loginname = @loginname

		select 
			@count = count(1)
		from @tbl

	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_sync_user_defaults =====


CREATE proc [dbo].[sp_sync_user_defaults]
as

	insert into User_Defaults(SysUser_Name)
	select name from sysusers
	where name not in (select SysUser_Name from User_Defaults)
	and issqlrole = 0
	and name not in 
	(
	 'INFORMATION_SCHEMA'
	,'sys'
	,'KATO'
	,'TEST'
	,'dbo'
	,'guest'
	)
	order by name

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_sys_open_new_session =====
create proc sp_sys_open_new_session
as
begin
	declare @cur_session_id bigint 

	set @cur_session_id =  isnull(dbo.get_session_id(), 0)
	
	if (@cur_session_id ! = 0)
	begin
		exec sp_qsessions_end 
			@session_id = @cur_session_id
	end
	
	exec sp_qsessions_add
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_temp =====
 create proc sp_temp
 as
 begin
	 select * from temp_services
	 where description in
	 (
	 select 
	description
	from temp_services
	group by description
	having COUNT(1) > 1
	 )
	 order by description
 end
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_TemplateFromAttendance =====
create proc sp_TemplateFromAttendance
(@AttendanceID bigint, @TemplateName nvarchar(512))
as
begin
	declare @TemplateID bigint
	--insert TemplatesTable(TemplateName)
	select @TemplateID = scope_identity()
	
	insert TemplateProductsTable(TemplateID,ProductPackageID,Qty,Dosage)
	select 
		 TemplateID			= @TemplateID
		,ProductPackageID	= r.product_package_id
		,Qty				= r.qty
		,Dosage				= r.dosage
	from attendance_product_requests r
	where attendance_id = @AttendanceID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_TheatreSchedule =====

create proc sp_TheatreSchedule
(
	 @Action		sysname		= 'Get.Schedule'
	,@AttendanceID	bigint		= 0
	,@Surgeon		int			= 0
	,@DateScheduled	datetime	= null
	,@DateStart		datetime	= null
	,@DateClose		datetime	= null
	,@Status		smallint	= 0
	,@EnumValue		bigint		= 0    out
	,@Success		bit			= 0	   out
	,@Message		sysname		= null out
)
as
begin
	Declare @TariffCodeID smallint

	select @Success = 1, @Message = 'Success'

	if(@Action = 'Get.Procedures')
	begin

		select 
			@TariffCodeID = TARIFF_CODE_ID 
		from Attendance 
		where Attendance_ID = @AttendanceID

		select
			 NB			= row_number() over(order by A.Attendance_Service_ID)
			,Procedures = S.Description
			,Date		= DBO.Format_DateTime(A.SERVICE_DT, 'dd-MMM-yy')
			,GDRG		= S.Code
			,AttendanceServiceID	= A.Attendance_Service_ID 
		from Attendance_Service A, DBO.FN_Service_List(@TariffCodeID, dbo.Today())  S
		where A.Service_ID = S.Service_ID
		and A.Attendance_ID = @AttendanceID
		and S.Group_ID = 3
	end

	if(@Action = 'Get.Schedule')
	begin
		select
			 NB			= row_number() over(order by t.DateScheduled)
			,Patient	= p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' +  p.Last_Name
			,Date		= dbo.format$(t.DateScheduled,'dd-MMM-yyyy hh:mm tt')
			--,Status		 = s.Description
			,AttendanceID = t.AttendanceID
			--,EnumValue	= t.EnumValue
		from TheatreScheduleTable t, attendance a, Patients p, TheatreScheduleStatus s
		where t.AttendanceID = a.Attendance_ID
		and a.Patient_ID =  p.Patient_ID
		and t.Status =  s.EnumValue
		and t.DateScheduled between @DateStart and @DateClose
		order by t.DateScheduled
	end

	if(@Action = 'Create.Schedule')
	begin
		begin try
			if exists(select 1 from TheatreScheduleTable where AttendanceID = @AttendanceID and DateScheduled = @DateScheduled)
			begin
				update TheatreScheduleTable set
					Surgeon = @Surgeon
				where AttendanceID = @AttendanceID
				and DateScheduled = @DateScheduled
			end
			else
			begin
				Insert TheatreScheduleTable(AttendanceID,DateScheduled,Surgeon) values(@AttendanceID,@DateScheduled,@Surgeon)
			end
		end try
		begin catch
			select @Success = 0, @Message = error_message()
			return -1
		end catch
		return 0
	end

	if(@Action = 'Update.Schedule')
	begin
		begin try
			update TheatreScheduleTable set 
				 DateScheduled = @DateScheduled
				,Surgeon = @Surgeon
				,Status	 = @Status
			where EnumValue = @EnumValue
		end try
		begin catch
			select @Success = 0, @Message = error_message()
			return -1
		end catch
		return 0
	end

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_tools_view =====
CREATE proc [dbo].[sp_tools_view]
as
begin
	select
		tool_id
		,name
		,allow_view =	convert(bit,
						(case isnull(menu_id,-1) 
						when -1 then 1 
						when	0 then 0 
						else dbo.fn_has_menu_permit(menu_id,default,'View') end))

		,allow_update = convert(bit,
						(case isnull(menu_id,-1) 
						when -1 then 1 
						when 0 then 0 
						else dbo.fn_has_menu_permit(menu_id,default,'Update') end))
	from Tools
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_update_attendance_page =====
create proc sp_update_attendance_page
(@image_id bigint, @image image
, @error_number int = 0 output
, @error_message sysname =  null output)
as
begin
	select @error_number = 0, @error_message = ''
	begin try
		update Attendance_Images set
			Photo = @image
		where Photo_ID = @image_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch
	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_update_attendance_service =====

create proc sp_update_attendance_service
(
	 @id		bigint
	,@frq		int		
	,@error_id	int		= 0	 output
	,@error_msg	sysname = '' output
)
as
begin
	begin try
		update Attendance_Service set
		FrQ = @frq
		where Attendance_Service_ID = @id
		
		select
			 @error_id = isnull(ERROR_NUMBER(),0)
			,@error_msg = isnull(ERROR_MESSAGE(),'')
		
	end try
	
	begin catch
		select
			 @error_id = isnull(ERROR_NUMBER(),0)
			,@error_msg = isnull(ERROR_MESSAGE(),'')
	end catch

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_update_attendance_service_opts =====
create proc sp_update_attendance_service_opts
(@attendance_id bigint, @service_opt varchar(20), @value bit)
as
begin
	if (@service_opt = 'diagnostic')
	begin
		update Attendance set diagnostic = @value
		where Attendance_ID = @attendance_id
	end
	
	if (@service_opt = 'pharmacy')
	begin
		update Attendance set pharmacy = @value
		where Attendance_ID = @attendance_id
	end

	if (@service_opt = 'allinc')
	begin
		update Attendance set allinc = @value
		where Attendance_ID = @attendance_id
	end
	

	if (@service_opt = 'unbundled')
	begin
		update Attendance set unbundled = @value
		where Attendance_ID = @attendance_id
	end
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_update_attendance_services_result_update =====

create proc sp_update_attendance_services_result_update
(
	 @attendance_service_id bigint
	,@result				varchar(300)
	,@normal				varchar(300)
	,@remarks				varchar(300)
	,@result_date			datetime
	,@error_number			int  = 0	 out
	,@error_message			sysname = '' out
)
as
begin
	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update Attendance_Service set 
			 result = @result
			,normal = @normal
			,remarks = @remarks
			,result_date = @result_date
		where Attendance_Service_ID = @attendance_service_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_update_attendance_status =====
CREATE proc [dbo].[sp_update_attendance_status]
(@attendance_id bigint,@status_id smallint)
as
begin
declare @billing_module smallint, @error_id int = 0, @tran_log_id bigint

	update Attendance
	set Status_ID = @status_id
	where Attendance_ID = @attendance_id

	set @error_id = @@error
	
	if (@error_id <> 0)
	begin
		return @error_id
	end
	
	if (@status_id ! = 1)
	begin
		return 0
	end

	select 
		@billing_module = Billing_Module_ID
		,@tran_log_id = Tran_Log_ID
	from Attendance
	where Attendance_ID = @attendance_id

	if (@billing_module  = 2)
	begin
		exec sp_extract_nhis_claim @attendance_id
	end
	
	update Item_Tran_Log
	set Status_ID = 1
	where Tran_Log_ID = @tran_log_id
	
end




GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_update_default_dept =====
create proc sp_update_default_dept
(@username		sysname
,@dept_id		int
,@error_number	int = 0		 out
,@error_message sysname = '' out)
as
begin
	select @error_message = '', @error_number = 0

	begin try
		update user_defaults set
			dept_id = @dept_id
		where SysUser_Name = @username
	end try
	begin catch
		select 
			 @error_number = error_number()
			,@error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_UPDATE_INVOICE_ITEM_BARCODE =====
CREATE PROC SP_UPDATE_INVOICE_ITEM_BARCODE
(@INVOICE_ITEM_ID BIGINT, @BARCODE VARCHAR(25))
AS
BEGIN
	
	UPDATE Invoice_Items SET Barcode = @BARCODE
	WHERE Invoice_Item_ID = @INVOICE_ITEM_ID
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_UPDATE_INVOICE_ITEM_EXPIRY_DT =====
CREATE PROC SP_UPDATE_INVOICE_ITEM_EXPIRY_DT
(@INVOICE_ITEM_ID BIGINT, @EXPIRY_DT DATE)
AS
BEGIN
	
	UPDATE Invoice_Items SET Expiry_Dt = @EXPIRY_DT
	WHERE Invoice_Item_ID = @INVOICE_ITEM_ID
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_UPDATE_INVOICE_ITEM_PRICE =====


CREATE PROC [dbo].[SP_UPDATE_INVOICE_ITEM_PRICE]
(@INVOICE_ITEM_ID BIGINT, @PRICE DECIMAL(20,6))
AS
BEGIN
	IF(@PRICE = 0)
	BEGIN
		RAISERROR('Amount must be greater than 0', 16,1)
		RETURN
	END
	
	UPDATE Invoice_Items SET Unit_Amt = @PRICE
	WHERE Invoice_Item_ID = @INVOICE_ITEM_ID
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_UPDATE_INVOICE_ITEM_QTY =====
CREATE PROC [dbo].[SP_UPDATE_INVOICE_ITEM_QTY]
(@INVOICE_ITEM_ID BIGINT, @QTY INT)
AS
BEGIN
	IF(@QTY = 0)
	BEGIN
		RAISERROR('Qty must be greater than 0', 16,1)
		RETURN
	END
	
	UPDATE Invoice_Items SET Qty = @QTY
	WHERE Invoice_Item_ID = @INVOICE_ITEM_ID
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_UPDATE_INVOICE_STATUS =====
CREATE PROC [dbo].[SP_UPDATE_INVOICE_STATUS]
(@INVOICE_ID BIGINT, @STATUS_ID SMALLINT)
AS
BEGIN
	DECLARE @CUR_STATUS SMALLINT, @COUNT INT

	SELECT 
		@CUR_STATUS = STATUS_ID
	FROM Invoice
	WHERE Invoice_ID = @INVOICE_ID
	
	IF (@STATUS_ID = 3)
	BEGIN
		IF (@CUR_STATUS = 3)
		BEGIN
			RAISERROR('Status must be pending',16,1)
			RETURN
		END
		
		IF (@CUR_STATUS = 1)
		BEGIN
			SELECT 
				@COUNT = COUNT(1) 
			FROM Invoice_Items
			WHERE Invoice_ID = @INVOICE_ID
			AND Invoice_Item_ID IN 
			(SELECT 
				Invoice_Item_ID 
			FROM Item_Tran_Details
				UNION
			SELECT 
				Invoice_Item_ID 
			FROM Item_Tran_Details_2)
			
			IF (@COUNT > 0)
			BEGIN
				RAISERROR('Transactions Exist For Invoice Items',16,1)
				RETURN	
			END

		END
	END
	
	IF (@STATUS_ID = 2)
	BEGIN
		IF (@CUR_STATUS = 2)
		BEGIN
			RAISERROR('Status must be Cancelled/Approved',16,1)
			RETURN
		END
		
		IF (@CUR_STATUS = 1)
		BEGIN
			SELECT 
				@COUNT = COUNT(1) 
			FROM Invoice_Items
			WHERE Invoice_ID = @INVOICE_ID
			AND Invoice_Item_ID IN 
			(SELECT 
				Invoice_Item_ID 
			FROM Item_Tran_Details
				UNION
			SELECT 
				Invoice_Item_ID 
			FROM Item_Tran_Details_2)
			
			IF (@COUNT > 0)
			BEGIN
				RAISERROR('Transactions Exist For Invoice Items',16,1)
				RETURN	
			END
		END
	END

	
	IF (@STATUS_ID = 1)
	BEGIN
		IF (@CUR_STATUS IN (1,3))
		BEGIN
			RAISERROR('Status must be Pending',16,1)
			RETURN
		END
	
	END

	UPDATE Invoice SET Status_ID = @STATUS_ID
	WHERE Invoice_ID = @INVOICE_ID
END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_UPDATE_ITEM_TRAN_DETAILS =====

CREATE proc SP_UPDATE_ITEM_TRAN_DETAILS
(@DETAIL_LOG_ID BIGINT, @QTY INT)
AS
begin
	DECLARE @DETAIL_TABLE_ID TINYINT, @TARIFF_CODE_ID SMALLINT
	SELECT 
		 @DETAIL_TABLE_ID = T.Log_Detail_Table_ID
		,@TARIFF_CODE_ID = T.Tariff_Code_ID 
	FROM Item_Tran_Log T, Item_Detail_Log D
	WHERE T.Tran_Log_ID = D.Tran_Log_ID
	AND D.Detail_Log_ID = @DETAIL_LOG_ID
	
	IF(@DETAIL_TABLE_ID = 1)
	BEGIN
		UPDATE Item_Tran_Details
		SET Qty = @QTY 
		WHERE Detail_Log_ID = @DETAIL_LOG_ID

	END

	IF(@DETAIL_TABLE_ID = 2)
	BEGIN
		UPDATE Item_Tran_Details_2
			SET Qty = @QTY, Unit_Amt = DBO.Detail_Product_Cost(@DETAIL_LOG_ID)
		WHERE Detail_Log_ID = @DETAIL_LOG_ID

		update attendance_service
			set FrQ = @QTY
		where Guid in (select Guid from Item_Tran_Details_2 where Detail_Log_ID = @DETAIL_LOG_ID)
	END
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_UPDATE_ITEM_TRANSFER_STATUS =====
CREATE PROC SP_UPDATE_ITEM_TRANSFER_STATUS
(@TRANSFER_ID BIGINT, @STATUS_ID SMALLINT)
AS
BEGIN
	UPDATE Item_Transfer 
	SET Status_ID = @STATUS_ID 
	WHERE Transfer_ID = @TRANSFER_ID
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_update_request_detail_qty =====
CREATE proc [dbo].[sp_update_request_detail_qty]
(@detail_id int, @qty int, @column char(1))
as
begin
	if(@column = 'R')
	begin
		update request_details
		set request_qty = @qty
		where id = @detail_id
	end

	if(@column = 'S')
	begin
		update request_details
		set supply_qty = @qty
		where id = @detail_id
	end
	
	if(@column = 'M')
	begin
		update request_details
		set supply_qty = request_qty
		where id = @detail_id
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_update_request_details =====

create proc sp_update_request_details
(@id int, @qty int, @column char(1))
as
begin

	if(@column = 'R')
	begin
		update request_details
		set request_qty = @qty
		where id = @id
	end

	if(@column = 'S')
	begin
		update request_details
		set supply_qty = @qty
		where id = @id
	end
end
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_update_request_status_id =====
CREATE proc sp_update_request_status_id
(@request_id int, @status_id tinyint, @error_id int output)
as
begin
	update requests set status_id = @status_id
	where request_id = @request_id
	
	set @error_id = @@ERROR
	return
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_UPDATE_USER_DEFAULT =====
CREATE PROC [dbo].[SP_UPDATE_USER_DEFAULT]
(@USER_NAME SYSNAME, @BRANCH_ID INT = 0, @WAREHOUSE_ID INT = 0)
AS
BEGIN


	IF NOT EXISTS(SELECT * FROM User_Defaults WHERE SysUser_Name = @USER_NAME)
	BEGIN
		INSERT INTO [User_Defaults](SysUser_Name) VALUES (@USER_NAME)
	END
	
	IF (@BRANCH_ID != 0)
	BEGIN
		SELECT 
			@WAREHOUSE_ID = MIN(WareHouse_ID) 
		FROM WareHouses 
		WHERE Branch_ID = @BRANCH_ID
		
		UPDATE User_Defaults 
			 SET Branch_ID = @BRANCH_ID
			,WareHouse_ID  = @WAREHOUSE_ID
		WHERE SysUser_Name = @USER_NAME
		
		RETURN 1
	END
	
	
		UPDATE User_Defaults 
			 SET Branch_ID = (CASE @BRANCH_ID WHEN 0 THEN Branch_ID ELSE @BRANCH_ID END)
			,WareHouse_ID  = (CASE @WAREHOUSE_ID WHEN 0 THEN WareHouse_ID ELSE @WAREHOUSE_ID END)
			,dept_id	 = 1
		WHERE SysUser_Name = @USER_NAME

	
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_UPDATE_USER_PASSWD =====
CREATE PROC SP_UPDATE_USER_PASSWD
@LOGIN_NAME SYSNAME, @OLD_PASSWORD SYSNAME , @NEW_PASSWORD SYSNAME
AS
BEGIN
 EXEC SP_PASSWORD @OLD_PASSWORD, @NEW_PASSWORD, @LOGIN_NAME
 /*
 DECLARE @SQL NVARCHAR(300) = 'ALTER LOGIN ' + @LOGIN_NAME 
							+ ' WITH PASSWORD =' + '''' + @NEW_PASSWORD + ''''
							+ ' OLD_PASSWORD =' + '''' + @OLD_PASSWORD + ''''
	EXECUTE(@SQL)
*/
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_UpdateMiscRate =====

CREATE proc sp_UpdateMiscRate
(
	 @ID		bigint
	,@Rate		decimal(10,2)		
	,@ErrorNumber	int		= 0	 output
	,@ErrorMessage	sysname = '' output
)
as
begin

	declare @HasPermit bit = dbo.fn_has_menu_permit(64,system_user,'Update')
	
	if (@HasPermit = 0)
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'User Has No Permit To Define Misc Price'	
		return -1	
	end

	select @ErrorNumber = 0, @ErrorMessage = 'Success'

	
	begin try
		update Attendance_Service set
		Unit_Amt = @Rate
		where Attendance_Service_ID = @ID
		
		select
			 @ErrorNumber = isnull(ERROR_NUMBER(),0)
			,@ErrorMessage = isnull(ERROR_MESSAGE(),'')
		
	end try
	
	begin catch
		select
			 @ErrorNumber = isnull(ERROR_NUMBER(),0)
			,@ErrorMessage = isnull(ERROR_MESSAGE(),'')
	end catch
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_UpdateServiceTariff =====

create proc sp_UpdateServiceTariff
(@ServiceID int, @TariffCodeID smallint
,@Amt decimal(20,2),@EffectDate date
,@ErrorNumber int = 0 out
,@ErrorMessage sysname = '' out)
as
begin
	declare @Count int = 0, @TariffID bigint
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	
	select
		@TariffID = Tariff_ID
	from Service_Tariff t
	where Service_ID = @ServiceID
	and Tariff_Code_ID = @TariffCodeID
	and Effective_Dt = @EffectDate
	and t.Branch_ID = 1
	
	select @TariffID = isnull(@TariffID,0)
	
	if(@TariffID = 0)
	begin
		begin try
			insert Service_Tariff(Batch_ID, Tariff_Code_ID, Service_ID, Effective_Dt, Amt, Branch_ID) values
			(1,@TariffCodeID,@ServiceID, @EffectDate,@Amt,1)
		end try
		begin catch
			select @ErrorNumber = -1, @ErrorMessage = error_message()
			return -1
		end catch
		return 0
	end
	
	begin try
		update Service_Tariff set Amt = @Amt where Tariff_ID = @TariffID
	end try
	begin catch
		select @ErrorNumber = -1, @ErrorMessage = error_message()
		return -1
	end catch
	return 0	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_UpdateTopUpServceTariff =====
create proc sp_UpdateTopUpServceTariff
(@ServiceID int, @TariffCodeID smallint
,@Amt decimal(20,2),@EffectDate date
,@ErrorNumber int = 0 out, @ErrorMessage sysname = '' out)
as
begin
	declare 
		 @Count int = 0
		,@TopUpServiceID bigint
	
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	
	exec sp_GetTopUpServiceID 
			 @ServiceID
			,@TopUpServiceID	out
			,@ErrorNumber		out
			,@ErrorMessage		out
			
	exec sp_UpdateServiceTariff
		@TopUpServiceID,@TariffCodeID,@Amt,@EffectDate,@ErrorNumber out,@ErrorMessage out
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_UpdateWardDetails =====
create proc sp_UpdateWardDetails
(
	 @WardID		int
	,@WardName		varchar(300)
	,@GenderID		char(1)
	,@MinAge		int
	,@MaxAge		int
	,@RateServiceID int
	,@AutoCharge	bit
	,@Active		bit
	,@Successful	bit		out
	,@Message		sysname out
)
as
begin
	begin try
		update wards set
			name = @WardName
			,GenderID = @GenderID
			,MinAge = @MinAge
			,MaxAge = @MaxAge
			,RateServiceID = @RateServiceID
			,AutoCharge = @AutoCharge
			,Active = @Active
		where ward_id = @WardID
	end try
	begin catch
		select @Successful = 0, @Message = error_message()
		return -1
	end catch

	select @Successful = 1, @Message = 'Success'
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_UpdateWards =====
create proc SP_UpdateWards
as
begin
	declare @Wards table (WardID int not null primary key, Admitted int not null default(0), Detained int not null default(0))

	insert @Wards(WardID) select ward_id from wards

	update @Wards set
		 Detained = t.Detained
		,Admitted = t.Admitted
	from @Wards w, 
	(
		select
			WardID = ward_id, 
			Admitted = sum(case when Outcome_ID = 2 then 1 else 0 end), 
			Detained = sum(case when Outcome_ID = 3 then 1 else 0 end)
		from attendance
		where OPD_IPD_ID = 2
		and Outcome_ID in (2,3)
		group by ward_id
	) t
	where w.WardID = t.WardID

	update Wards set
		 Admitted = d.Admitted
		,Detained = d.Detained
	from wards w, @Wards d
	where w.ward_id = d.WardID
end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_upgraddiagrams =====

	CREATE PROCEDURE dbo.sp_upgraddiagrams
	AS
	BEGIN
		IF OBJECT_ID(N'dbo.sysdiagrams') IS NOT NULL
			return 0;
	
		CREATE TABLE dbo.sysdiagrams
		(
			name sysname NOT NULL,
			principal_id int NOT NULL,	-- we may change it to varbinary(85)
			diagram_id int PRIMARY KEY IDENTITY,
			version int,
	
			definition varbinary(max)
			CONSTRAINT UK_principal_name UNIQUE
			(
				principal_id,
				name
			)
		);


		/* Add this if we need to have some form of extended properties for diagrams */
		/*
		IF OBJECT_ID(N'dbo.sysdiagram_properties') IS NULL
		BEGIN
			CREATE TABLE dbo.sysdiagram_properties
			(
				diagram_id int,
				name sysname,
				value varbinary(max) NOT NULL
			)
		END
		*/

		IF OBJECT_ID(N'dbo.dtproperties') IS NOT NULL
		begin
			insert into dbo.sysdiagrams
			(
				[name],
				[principal_id],
				[version],
				[definition]
			)
			select	 
				convert(sysname, dgnm.[uvalue]),
				DATABASE_PRINCIPAL_ID(N'dbo'),			-- will change to the sid of sa
				0,							-- zero for old format, dgdef.[version],
				dgdef.[lvalue]
			from dbo.[dtproperties] dgnm
				inner join dbo.[dtproperties] dggd on dggd.[property] = 'DtgSchemaGUID' and dggd.[objectid] = dgnm.[objectid]	
				inner join dbo.[dtproperties] dgdef on dgdef.[property] = 'DtgSchemaDATA' and dgdef.[objectid] = dgnm.[objectid]
				
			where dgnm.[property] = 'DtgSchemaNAME' and dggd.[uvalue] like N'_EA3E6268-D998-11CE-9454-00AA00A3F36E_' 
			return 2;
		end
		return 1;
	END
	
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_user_dept_available =====
create proc sp_user_dept_available
(@username sysname)
as
begin
	select 
		 dept_id
		,description = convert(varchar(300), name)
	from qdepts
	where dept_id not in
	(select dept_id from User_Defaults where SysUser_Name = @username)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_user_dept_available_view =====
CREATE proc sp_user_dept_available_view
as
begin
	select 
	 dept_id
	,name
	 from qdepts
	where dept_id not in
	(select dept_id from User_Defaults where SysUser_Name = system_user)
	order by name asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_user_dept_update =====
CREATE proc sp_user_dept_update
(@dept_id int, @error_number int = 0 out, @error_message sysname = '' out)
as
begin
	select @error_number = 0, @error_message = 'Successful !!'
	begin try
		update User_Defaults set 
			dept_id = @dept_id
		where SysUser_Name = system_user
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_user_permit_view =====
CREATE proc sp_user_permit_view
(@user_name sysname = null)
as
begin
	select
		 menu_id = m.menu_id
		,description = m.description
		,allow_view  = dbo.fn_has_menu_permit(m.menu_id, @user_name,'View')
		,allow_modify = dbo.fn_has_menu_permit(m.menu_id, @user_name,'Update')
	from App_Menu m
	order by group_id, description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_user_permit_view_updated =====
create proc sp_user_permit_view_updated
(@user_name sysname = null, @group_id int = 0, @search varchar(50) = '')
as
begin
	select
		 menu_id = m.menu_id
		,description = m.description
		,allow_view  = dbo.fn_has_menu_permit(m.menu_id, @user_name,'View')
		,allow_modify = dbo.fn_has_menu_permit(m.menu_id, @user_name,'Update')
	from App_Menu m
	where (case @group_id when 0 then 0 else m.group_id end) = @group_id
	and m.Description like '%' + @search + '%'
	order by group_id, description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_user_profile_view =====

CREATE proc sp_user_profile_view
as
begin
	select
		 default_id		= u.dept_id
		,Name			= u.SysUser_Name
		,Department		= d.name
		,Facility		= b.Name
		,Warehouse		= w.Name
		,LastModify		= u.modify_by + ' ' + dbo.format$(u.modify_dt,'ddd dd/MM/yyyy hh:mm tt')
		,dept_id		= u.dept_id
	from user_defaults u, Facility_Branches b, WareHouses w, qdepts d
	where u.Branch_ID = b.Branch_ID
	and u.WareHouse_ID = w.WareHouse_ID
	and u.dept_id = d.dept_id
	and u.SysUser_Name = system_user
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_VerifyNHISListAttendanceTypes =====
create proc sp_VerifyNHISListAttendanceTypes
as
begin
	select
		 AttendanceTypeID	=  t.Attendance_Type_ID
		,Description		= t.Description
	from Attendance_Types t
	order by 2 asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_VerifyNHISListOPDIPD =====
create proc sp_VerifyNHISListOPDIPD
as
begin
	select
		 OIPDID	=  o.OPD_IPD_ID
		,Description	= o.code + ' - ' + o.Description
	from OPD_IPD o
	order by 1 asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_view_attendance_page =====

create proc sp_view_attendance_page
(@image_id bigint)
as
begin
	select
		 photo_id	= a.Photo_ID
		,page_no	= a.page_no
		,Photo		= a.Photo
		,branch		= b.Name
		,Create_By	= a.Create_By
		,created_on = dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
	from Attendance_Images a, Facility_Branches b
	where a.Branch_ID = b.Branch_ID
	and a.Photo_ID = @image_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_view_attendance_pages =====

create proc sp_view_attendance_pages
(@attendance_id bigint)
as
begin
	select
		 photo_id	= a.Photo_ID
		,page_no	= a.page_no
		,Photo		= a.Photo
		,branch		= b.Name
		,Create_By	= a.Create_By
		,created_on = dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
	from Attendance_Images a, Facility_Branches b
	where a.Branch_ID = b.Branch_ID
	and a.Attendance_ID = @attendance_id
	order by page_no asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_view_attendances_by_mode =====

create proc sp_view_attendances_by_mode
(
	 @effect_date	date
	,@ending_date	date
	,@mode			smallint = 0
)
as
begin
	select 
		 claim_no	= a.attendance_id
		,begin_dt	= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,time_tm	= dbo.format$(a.start_tm,'hh:mm tt')
		,end_dt		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,oipd		= i.code
		,card_no	= c.card_no
		,folder_no	= p.folder_no
		,name		= upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,gender		= p.gender_id
		,age		= datediff(year,p.birth_dt,a.start_dt)
		,phone_no	= p.mobile_no
		,mode		= b.name
		,pat_bal	= dbo.format#(p.balance,'#.##')
		,pat_bill	= dbo.format#(a.amt_patient,'#.##')
		,acr_bill	= dbo.format#(a.amt_accreditor,'#.##')
		,drugs		= dbo.format#(a.amt_prod_total,'#.##')
		,srvcs		= dbo.format#(a.amt_service,'#.##')
		,total		= dbo.format#(a.amt_total,'#.##')
		,status		= s.description
		,accreditor	= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,create_by	= a.create_by
		,create_dt	= dbo.format$(a.create_dt,'dd/MM/yyy hh:mm tt')
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Start_Dt between @effect_date and @ending_date
	and (case @mode when 0 then @mode else a.Billing_Module_ID end) = @mode
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_view_debitors_options =====

create proc sp_view_debitors_options
as
begin
	select
		 id				= CONVERT(smallint,-1)
		,description	= convert(varchar(50),'Debtors')
	union all
	select
		 id				= CONVERT(smallint, 1)
		,description	= convert(varchar(50),'Creditors(')
	union all
	select
		 id				= CONVERT(smallint,0)
		,description	= convert(varchar(50),'Debtors & Creditors')
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_view_debtors =====


CREATE proc sp_view_debtors
(@option_id smallint = 0, @search varchar(100) = '')
as
begin

	if(@option_id = -1) -- debtors
	begin
		select
			 patient_id	= p.Patient_ID
			,folder_no	= p.folder_no
			,name		= dbo.ProperCase(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
			,gender		= p.gender_id
			,age		= datediff(year,p.birth_dt,GETDATE())
			,photo		= isnull(p.Photo,f.photo)
			,phone_no	= p.mobile_no
			,bal		= dbo.format#(p.Balance2,'¢#.##')
			,first_visit= dbo.format$(p.Enroll_Dt,'dd/MMM/yy')
			,last_visit	= dbo.format$(dbo.last_attendance_date(p.patient_id),'dd/MMM/yy')
		from 
		 patients			p
		 ,photo				f
		 where p.Balance2 < 0
		 and 
		 (
		 (Folder_No like '%' + @search + '%')
		 or (dbo.ProperCase(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name)) like '%' + @search + '%')
		 )
		 and f.Photo_ID			= 2
		order by p.Balance2 asc
	end
	
	if(@option_id = 1) --- creditors
	begin
		select
			 patient_id	= p.Patient_ID
			,folder_no	= p.folder_no
			,name		= dbo.ProperCase(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
			,gender		= p.gender_id
			,age		= datediff(year,p.birth_dt,GETDATE())
			,photo		= isnull(p.Photo,f.photo)
			,phone_no	= p.mobile_no
			,bal		= dbo.format#(p.balance2,'¢#.##')
			,first_visit= dbo.format$(p.Enroll_Dt,'dd/MMM/yy')
			,last_visit	= dbo.format$(dbo.last_attendance_date(p.patient_id),'dd/MMM/yy')
		from 
		 patients			p
		 ,photo				f
		 where p.Balance2 > 0
		 and 
		 (
		 (Folder_No like '%' + @search + '%')
		 or (dbo.ProperCase(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name)) like '%' + @search + '%')
		 )
		 and f.Photo_ID			= 2
		order by p.Balance2 asc
	end
	
	if(@option_id = 0) --- both
	begin
		select
			 patient_id	= p.Patient_ID
			,folder_no	= p.folder_no
			,name		= dbo.ProperCase(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
			,gender		= p.gender_id
			,age		= datediff(year,p.birth_dt,GETDATE())
			,photo		= isnull(p.Photo,f.photo)
			,phone_no	= p.mobile_no
			,bal		= dbo.format#(p.Balance2,'¢#.##')
			,first_visit= dbo.format$(p.Enroll_Dt,'dd/MMM/yy')
			,last_visit	= dbo.format$(dbo.last_attendance_date(p.patient_id),'dd/MMM/yy')
		from 
		  patients			p
		 ,photo				f
		 where p.Balance2 <> 0
		and 
		 (
		 (Folder_No like '%' + @search + '%')
		 or (dbo.ProperCase(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name)) like '%' + @search + '%')
		 )
		 and f.Photo_ID			= 2
		order by p.Balance2 asc
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_view_last_100 =====

CREATE proc sp_view_last_100
(@search varchar(100) = '')
as
begin
	select top 100
		 claim_id = a.Attendance_ID
		,card_no	= c.card_no
		,folder_no	= p.folder_no
		,name		= dbo.ProperCase(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name))
		,gender		= p.gender_id
		,age		= datediff(year,p.birth_dt,a.start_dt)
		,photo		= isnull(p.Photo,f.photo)
		,phone_no	= p.mobile_no
		,mode		= b.name
		,bal		= dbo.format#(p.balance2,'#.##')
		,oipd		= i.code
		,create_dt	= dbo.format$(a.create_dt,'dd-MMM-yy hh:mm tt')
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	,photo				f
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and f.Photo_ID			= 2
	and upper(convert(varchar(100),p.first_name + isnull(' ' + p.middle_name,'') + ' ' + p.last_name)) like '%' + @search + '%'
	order by a.Attendance_ID desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_view_patient_claims =====
CREATE proc sp_view_patient_claims
(
	@patient_id	 int
)
as
begin

	select
		 claim_no	= a.Attendance_ID
		,begin_dt	= dbo.format$(a.start_dt,'dd/MM/yyyy')
		,time_tm	= dbo.format$(a.start_tm,'hh:mm tt')
		,end_dt		= dbo.format$(a.end_dt,'dd/MM/yyyy')
		,card_no	= ac.card_no
		,mode		= b.Name
		,oipd		= (case when t.ShortDesc is null then i.code else t.ShortDesc end)
		,bill		= dbo.format#(a.amt_total,'#.##')
		,status		= s.description
		,accreditor	= (select name from accreditors ac where ac.accreditor_id = a.accreditor_id)
		,status		= s.description
		,create_by	= a.create_by
		,create_dt	= dbo.format$(a.create_dt,'dd/MM/yy hh:mm tt')
		,btnEdit	= convert(sysname, 'Modify Attendance')
		,AtType		= t.Description
		,VerifyCode = a.verify_code
	from attendance		a
	,patients			p
	,billing_modules	b
	,attendance_status  s
	,patient_cards		c
	,opd_ipd			i
	,Attendance_Types   t
	,AttendanceCards	ac
	where a.patient_id		= p.patient_id
	and a.billing_module_id = b.billing_module_id
	and a.status_id			= s.status_id
	and a.card_id			= c.card_id
	and a.opd_ipd_id		= i.opd_ipd_id
	and a.Attendance_Type_ID = t.Attendance_Type_ID
	and a.Attendance_ID		= ac.Attendance_ID
	and p.Patient_ID		= @patient_id
	order by a.Attendance_ID desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_view_patient_pmt_attendance =====

create proc sp_view_patient_pmt_attendance
(@patient_id int)
as
begin
	select 
		 attendance_id	= convert(bigint,0)
		,description	= 'No Attendance Claim Link'
		,status_id		= CONVERT(smallint,200)
		
	union all
	
	select 
		 attendance_id	= a.Attendance_ID
		,description	= convert(varchar(50),attendance_id) 
						+ ' - ' + b.Name 
						+ ' (' + dbo.format#(a.Amt_Patient,'GHS #.##') + ')'
						+ ' (' + s.Description + ')'
		,status_id		= a.Status_ID	
	from Attendance  a, Billing_Modules b, Attendance_Status s
	where a.Billing_Module_ID = b.Billing_Module_ID
	and a.Status_ID = s.Status_ID
	and a.Patient_ID = @patient_id
	order by Status_ID desc, Attendance_ID desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_view_payment_journals =====

create proc sp_view_payment_journals
(
	 @option_id		smallint		= 0
	,@search		varchar(100)	= null
	,@journal_id	int				= null
)
as
begin

	if (@option_id = 0) -- show all journals
	begin
		select 
			journal_id
			,description
		from Payment_Journal
		order by 1
	end

	if (@option_id = 1) -- show all User Payment Journals
	begin
		select 
			journal_id
			,description
		from Payment_Journal
		where is_visible = 1
		and Value = 1
		order by 1
	end
	
	if (@option_id = -1) -- show all User Reversal Journals
	begin
		select 
			journal_id
			,description
		from Payment_Journal
		where is_visible = 1
		and Value = -1
		order by 1
	end

	if (@option_id = 2) -- show Journals by journal_id
	begin
		select 
			journal_id
			,description
		from Payment_Journal
		where Journal_ID = @journal_id
	end
	
	if (@option_id = 3) -- show Journals by parent_id
	begin
		select 
			journal_id
			,description
		from Payment_Journal
		where parent_id = @journal_id
		order by Journal_ID
	end

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_alert_items =====

create proc sp_vw_alert_items
(@alert_id int)
as
begin
	if (@alert_id = 1)
	begin
		select 
			description  = CONVERT(varchar(100),Card_No)
		from Patient_Cards
		where End_Dt < CONVERT(date,getdate())
		and Status_ID = 1
	end
	
	if (@alert_id = 2)
	begin
		select 
			description  = CONVERT(varchar(100), a.Attendance_ID)
			from Attendance a
			where End_Dt < CONVERT(date,getdate())
			and Status_ID = 2
	end
	
	if (@alert_id = 3)
	begin
			select 
				description  = CONVERT(varchar(100), r.request_id)
			from requests r
			where r.status_id in (4)
			and r.supply_warehouse_id = dbo.My_WareHouse_ID()
	end	


	if (@alert_id = 4)
	begin
			select 
				description  = CONVERT(varchar(100), r.request_id)
			 from requests r
			where r.status_id in (2)
			and r.request_warehouse_id = dbo.My_WareHouse_ID()
	end	
	
	if (@alert_id = 5)
	begin
			select distinct
				description  = CONVERT(varchar(100), s.Part_No + ' ' + s.Product_Name)
			from VW_Inventory_Stock s
			where WareHouse_ID = dbo.My_WareHouse_ID()
			and datediff(day, GETDATE(),Expiry_Dt) < 15
			and datediff(day, GETDATE(),Expiry_Dt) > 1
	end	
	
	if (@alert_id = 6)
	begin
			select distinct
				description  = CONVERT(varchar(100), s.Part_No + ' ' + s.Product_Name)
			from VW_Inventory_Stock s
			where WareHouse_ID = dbo.My_WareHouse_ID()
			and datediff(day, GETDATE(),Expiry_Dt) < 1
	end
end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_alerts =====

CREATE proc [dbo].[sp_vw_alerts]
as
select 
	id = a.id
   ,description = '(' + dbo.format_number(a.items,0,'','F') + ') ' + a.description + ' to process' 
from vw_alerts a
where a.items > 0
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_APP_MENU =====
CREATE PROC [dbo].[SP_VW_APP_MENU]
(
 @TYPE VARCHAR(10) = 'PARENT'
,@PARENT_ID INT  = 0
,@USER_NAME SYSNAME = ''
,@SHOW_PERMITTED BIT = 0
)
AS
BEGIN

	SELECT @USER_NAME = (CASE WHEN @USER_NAME = '' THEN SUSER_SNAME() ELSE @USER_NAME END)

		IF (@TYPE = 'PARENT')
		BEGIN
			SELECT 
				 Menu_ID = G.GROUP_ID
				,Description = G.Description
				,Photo		= ISNULL(G.Photo, P.PHOTO)
				,Form_ID	= 0
				,Form_Name  = 'Menu'
				,Chk		= CONVERT(BIT, 0)
			FROM App_Menu_Groups G, Photo P
			WHERE P.Photo_ID = 5
			AND Group_ID IN (
			select Group_ID 
			from App_Menu 
			where Group_ID ! = 2
			and (CASE @SHOW_PERMITTED WHEN 0 THEN 0 ELSE DBO.Can_View_Menu_ID(MENU_ID, @USER_NAME) END) = @SHOW_PERMITTED
			)
			ORDER BY G.Order_ID
		END
		
		IF (@TYPE = 'CHILD')
		BEGIN
			SELECT 
				 Menu_ID = G.Menu_ID
				,Description = G.Description
				,Photo		= ISNULL(G.Photo, P.PHOTO)
				,Form_ID	= A.Form_ID
				,Form_Name  = A.Name
				,Chk		= DBO.Can_View_Menu_ID(MENU_ID, @USER_NAME)
			FROM App_Menu G, App_Forms A, Photo P
			WHERE G.Form_ID = A.Form_ID
			and Group_ID ! = 2
			AND P.Photo_ID = 5
			AND G.Group_ID = @PARENT_ID
			AND (CASE @SHOW_PERMITTED WHEN 0 THEN 0 ELSE DBO.Can_View_Menu_ID(MENU_ID, @USER_NAME) END) = @SHOW_PERMITTED
			ORDER BY G.Order_ID
		END
END


/*
select * from App_Menu
where Description like '%summary%'

declare 
	 @error_number int
	,@error_message sysname = ''
	,@attendance_id bigint = 10041
	,@status_id smallint = 1

exec sp_bill_update_status 
 @attendance_id = @attendance_id
, @status_id  = @status_id
, @error_number = @error_number out
, @error_message = @error_message out

select @error_message, @error_number

10039

select top 20
* 
from Attendance
where Status_ID = 1


update attendance set Status_ID = 2 where attendance_id = 10041

select * from App_Menu_Users
select * from  App_Menu_Groups
select Menu_ID,Description from App_Menu
where Group_ID = 2


select * from Item_Tran_Log where Tran_Log_ID in
(select Tran_Log_ID from attendance where attendance_id = 10041)

select top 20  * from Item_Tran_Log


select * from Tran_Status
select * from Attendance_Status
*/

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_APP_MENU2 =====
CREATE proc SP_VW_APP_MENU2
(
	 @TYPE				VARCHAR(10) = 'PARENT'
	,@PARENT_ID			INT  = 0
	,@USER_NAME			SYSNAME = ''
	,@SHOW_PERMITTED	BIT = 0
)
AS
BEGIN

	SELECT @USER_NAME = (CASE WHEN @USER_NAME = '' THEN SUSER_SNAME() ELSE @USER_NAME END)

		IF (@TYPE = 'PARENT')
		BEGIN
			SELECT 
				 Menu_ID = G.GROUP_ID
				,Description = G.Description
				,Photo		= ISNULL(G.Photo, P.PHOTO)
				,Form_ID	= 0
				,Form_Name  = 'Menu'
				,Chk		= CONVERT(BIT, 0)
			FROM App_Menu_Groups G, Photo P
			WHERE P.Photo_ID = 5
			AND Group_ID IN (
			select Group_ID 
			from App_Menu 
			where (CASE @SHOW_PERMITTED WHEN 0 THEN 0 ELSE DBO.Can_View_Menu_ID(MENU_ID, @USER_NAME) END) = @SHOW_PERMITTED
			)
			ORDER BY G.Order_ID
		END
		
		IF (@TYPE = 'CHILD')
		BEGIN
			SELECT 
				 Menu_ID = G.Menu_ID
				,Description = G.Description + 
									(case dbo.fn_has_menu_permit(g.menu_id, @user_name,'Update') 
										when  1 then ' (User Can Modify)'
										when 0 then '' end)
				,Photo		= ISNULL(G.Photo, P.PHOTO)
				,Form_ID	= A.Form_ID
				,Form_Name  = A.Name
				,Chk		= DBO.Can_View_Menu_ID(MENU_ID, @USER_NAME)
			FROM App_Menu G, App_Forms A, Photo P
			WHERE G.Form_ID = A.Form_ID
			AND P.Photo_ID = 5
			AND G.Group_ID = @PARENT_ID
			AND (CASE @SHOW_PERMITTED WHEN 0 THEN 0 ELSE DBO.Can_View_Menu_ID(MENU_ID, @USER_NAME) END) = @SHOW_PERMITTED
			ORDER BY G.Order_ID
		END
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ATTENDANCE_DETAIL_BY_ID =====
CREATE proc [dbo].[SP_VW_ATTENDANCE_DETAIL_BY_ID]
(@ATTENDANCE_ID bigint)
AS
BEGIN
	SELECT 
		 Attendance_ID = A.Attendance_ID
		,Folder_No	= P.Folder_No
		,Card_No	= C.Card_No
		,Full_Name	= P.Full_Name
		,Gender		= P.Gender
		,Age		= DBO.FORMAT_QTY(DATEDIFF(YEAR, P.BIRTH_DT, A.START_DT)) + ' yr(s)'
		,OPD_IPD	= OI.Code
		,Pay_Mode	= B.Name
		,Tariff		= TC.Description
		,Accreditor		= (SELECT Name FROM Accreditors WHERE Accreditor_ID = A.Accreditor_ID)
		,Attendance_Type = T.Description
		,Diagnosis		= D.Name
		,Outcome		= O.Description
		,Status			= S.Description
		,Start_Dt		= DBO.Format_Date(A.START_DT, 'DDD DD MMM, YYYY')
		,End_Dt			= DBO.Format_Date(A.End_Dt, 'DDD DD MMM, YYYY')
		,Days			= DBO.FORMAT_QTY(DATEDIFF(DAY,A.START_DT,A.End_Dt))
		,Photo			= P.Photo
		,Create_by		= A.Create_by
		,Create_Dt		= DBO.Format_Date(A.Create_Dt, 'DDD DD MMM, YYYY')
		,Origin_Branch  = (SELECT Name FROM Facility_Branches WHERE Branch_ID = A.Origin_Branch_ID)
		,Current_Branch  = (SELECT Name FROM Facility_Branches WHERE Branch_ID = A.Current_Branch_ID)
		,Mobile_No		= P.Mobile_No
		,Tran_Log_ID	= A.Tran_Log_ID
		,Balance = P.Balance
		,diagnostic= a.diagnostic
		,pharmacy = a.pharmacy
		,allinc = a.allinc
		,unbundled = a.unbundled
		,Patient_ID = a.Patient_ID
	FROM Attendance A, VW_Patient_2 P, Billing_Modules B
	,Patient_Cards C, OPD_IPD OI, Attendance_Types T
	,Attendance_Status S, Outcome O, Tariff_Codes TC, Diagnosis_List D
	WHERE A.Patient_ID = P.Patient_ID
	AND A.Card_ID = C.Card_ID
	AND A.OPD_IPD_ID = OI.OPD_IPD_ID
	AND A.Attendance_Type_ID =  T.Attendance_Type_ID
	AND A.Status_ID = S.Status_ID
	AND A.Outcome_ID = O.Outcome_ID
	AND A.Billing_Module_ID = B.Billing_Module_ID
	AND A.Tariff_Code_ID = TC.Tariff_Code_ID
	AND A.Diagnosis_ID = D.Diagnosis_ID
	AND A.Attendance_ID = @ATTENDANCE_ID
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ATTENDANCE_DETAIL_BY_ID_2 =====

CREATE PROC [dbo].[SP_VW_ATTENDANCE_DETAIL_BY_ID_2]
(@ATTENDANCE_ID BIGINT)
AS
BEGIN
	SELECT 
		 Attendance_ID = A.Attendance_ID
		,Folder_No	= P.Folder_No
		,Card_No	= C.Card_No
		,Full_Name	= P.Full_Name
		,Gender		= P.Gender
		,Age		= DBO.FORMAT_QTY(DATEDIFF(YEAR, P.BIRTH_DT, A.START_DT)) + ' yr(s)'
		,OPD_IPD	= OI.Code
		,Pay_Mode	= B.Name
		,Tariff		= TC.Description
		,Accreditor		= (SELECT Name FROM Accreditors WHERE Accreditor_ID = A.Accreditor_ID)
		,Attendance_Type = T.Description
		,Diagnosis		= D.Name
		,Outcome		= O.Description
		,Status			= S.Description
		,Start_Dt		= DBO.Format_Date(A.START_DT, 'DDD DD MMM, YYYY')
		,End_Dt			= DBO.Format_Date(A.End_Dt, 'DDD DD MMM, YYYY')
		,Days			= DBO.FORMAT_QTY(DATEDIFF(DAY,A.START_DT,A.End_Dt))
		,Photo			= P.Photo
		,Create_by		= A.Create_by
		,Create_Dt		= DBO.Format_Date(A.Create_Dt, 'DDD DD MMM, YYYY')
		,Origin_Branch  = (SELECT Name FROM Facility_Branches WHERE Branch_ID = A.Origin_Branch_ID)
		,Current_Branch  = (SELECT Name FROM Facility_Branches WHERE Branch_ID = A.Current_Branch_ID)
		,Mobile_No		= P.Mobile_No
		,Tran_Log_ID	= A.Tran_Log_ID
		,Balance = P.Balance
		,Branch_Name = FB.Name
		,Address = fb.Address
		,Phone_1 = FB.Phone_1
		,Phone_2 = FB.Phone_2
		,Logo = FB.Logo
	FROM Attendance A, VW_Patient_2 P, Billing_Modules B, Facility_Branches FB
	,Patient_Cards C, OPD_IPD OI, Attendance_Types T
	,Attendance_Status S, Outcome O, Tariff_Codes TC, Diagnosis_List D
	WHERE A.Patient_ID = P.Patient_ID
	AND A.Card_ID = C.Card_ID
	AND A.OPD_IPD_ID = OI.OPD_IPD_ID
	AND A.Attendance_Type_ID =  T.Attendance_Type_ID
	AND A.Status_ID = S.Status_ID
	AND A.Outcome_ID = O.Outcome_ID
	AND A.Billing_Module_ID = B.Billing_Module_ID
	AND A.Tariff_Code_ID = TC.Tariff_Code_ID
	AND A.Diagnosis_ID = D.Diagnosis_ID
	AND A.Current_Branch_ID = FB.Branch_ID
	AND A.Attendance_ID = @ATTENDANCE_ID
END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ATTENDANCE_DIAGNOSIS =====

CREATE PROC [dbo].[SP_VW_ATTENDANCE_DIAGNOSIS]
(@ATTENDANCE_ID BIGINT)
AS
SELECT 
	 ID = A.ID
	,Date =  dbo.Format_DateTime(A.Diagnosis_Dt,'DD - MMM - yyyy')
	,GDRG = D.GDRG
	,ICD = D.ICD
	,Diagnosis = D.Diagnosis
	,Amount = DBO.FORMAT_MONEY(A.Amt,0)
	,Created = A.Create_By
	,Branch = B.Name
FROM Attendance_Diagnosis A, VW_Diagnosis_List D, Facility_Branches B
WHERE A.Diagnosis_ID = D.Diagnosis_ID
AND A.Branch_ID = B.Branch_ID
AND A.Attendance_ID = @ATTENDANCE_ID



GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ATTENDANCE_INVESTIGATIONS =====

CREATE PROC [dbo].[SP_VW_ATTENDANCE_INVESTIGATIONS]
(@ATTENDANCE_ID BIGINT)
AS
BEGIN
	DECLARE @TARIFF_CODE_ID SMALLINT
	SELECT 
		@TARIFF_CODE_ID = TARIFF_CODE_ID 
	FROM Attendance 
	WHERE Attendance_ID = @ATTENDANCE_ID
	
	SELECT
		 Inv_ID = A.Attendance_Service_ID 
		,GDRG = S.Code
		,Date = DBO.Format_DateTime(A.SERVICE_DT, 'DD - MMM - yyyy')
		,Description = S.Description
		,Amount = DBO.Format_Money(A.AMT,0)
	FROM Attendance_Service A, DBO.FN_Service_List(@TARIFF_CODE_ID, DBO.Today()) S
	WHERE A.Service_ID = S.Service_ID
	AND A.Attendance_ID = @ATTENDANCE_ID
	AND S.Group_ID = 2

END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_attendance_list_attendancetype =====

create proc sp_vw_attendance_list_attendancetype
as
begin
	select
		 opdipdid		=  t.Attendance_Type_ID
		,description	= t.Description
	from Attendance_Types t
	order by 2 asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_attendance_list_opdipd =====

create proc sp_vw_attendance_list_opdipd
as
begin
	select
		 opdipdid		=  o.OPD_IPD_ID
		,description	= o.code + ' - ' + o.Description
	from OPD_IPD o
	order by 1 asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_attendance_list_outcomes =====

create proc sp_vw_attendance_list_outcomes
as
begin
	select
		 outcome_id		=  o.Outcome_ID
		,description	= o.Description
	from Outcome o
	order by 1 asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ATTENDANCE_MISC =====


CREATE PROC [dbo].[SP_VW_ATTENDANCE_MISC]
(@ATTENDANCE_ID BIGINT)
AS
BEGIN
	DECLARE @TARIFF_CODE_ID SMALLINT
	SELECT 
		@TARIFF_CODE_ID = TARIFF_CODE_ID 
	FROM Attendance 
	WHERE Attendance_ID = @ATTENDANCE_ID
	
	SELECT
		 Misc_ID = A.Attendance_Service_ID 
		,GDRG = S.Code
		,Date = DBO.Format_DateTime(A.SERVICE_DT, 'DD - MMM - yyyy')
		,Description = S.Description
		,FrQ		= DBO.Format_Qty(A.FRQ)
		,Unit_Amt	= DBO.Format_Money(A.UNIT_AMT,0)
		,Amount = DBO.Format_Money(A.AMT,0)
	FROM Attendance_Service A, DBO.FN_Service_List(@TARIFF_CODE_ID, DBO.Today()) S
	WHERE A.Service_ID = S.Service_ID
	AND A.Attendance_ID = @ATTENDANCE_ID
	AND S.Group_ID = 5

END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ATTENDANCE_PROCEDURE =====

CREATE PROC [dbo].[SP_VW_ATTENDANCE_PROCEDURE]
(@ATTENDANCE_ID BIGINT)
AS
BEGIN
	DECLARE @TARIFF_CODE_ID SMALLINT
	SELECT 
		@TARIFF_CODE_ID = TARIFF_CODE_ID 
	FROM Attendance 
	WHERE Attendance_ID = @ATTENDANCE_ID
	
	SELECT
		 Proc_ID = A.Attendance_Service_ID 
		,GDRG = S.Code
		,Date = DBO.Format_DateTime(A.SERVICE_DT, 'DD - MMM - yyyy')
		,Description = S.Description
		,Amount = DBO.Format_Money(A.AMT,0)
	FROM Attendance_Service A, DBO.FN_Service_List(@TARIFF_CODE_ID, DBO.Today()) S
	WHERE A.Service_ID = S.Service_ID
	AND A.Attendance_ID = @ATTENDANCE_ID
	AND S.Group_ID = 3

END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ATTENDANCE_SEARCH_1 =====
CREATE PROC SP_VW_ATTENDANCE_SEARCH_1
(@SEARCH_OPTION VARCHAR(50), @BEGIN_DT DATE, @ENDING_DT DATE, @SEARCH_ID BIGINT, @SEARCH_STR VARCHAR(50))
AS
BEGIN

	IF (@SEARCH_OPTION = 'PATIENT_ID')
	BEGIN
		SELECT * FROM VW_Attendance_1
		WHERE Patient_ID = @SEARCH_ID
	END
	
	IF (@SEARCH_OPTION = 'CARD_NO')
	BEGIN
		SELECT * FROM VW_Attendance_1
		WHERE Card_No = @SEARCH_STR
	END

	IF (@SEARCH_OPTION = 'FOLDER_NO')
	BEGIN
		SELECT * FROM VW_Attendance_1
		WHERE Folder_No = @SEARCH_STR
	END
	
	IF (@SEARCH_OPTION = 'ACCREDITOR_ID')
	BEGIN
		SELECT * FROM VW_Attendance_1
		WHERE Accreditor_ID = @SEARCH_ID
		AND End_Dt BETWEEN @BEGIN_DT AND @ENDING_DT
	END

END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ATTENDANCE_SEARCH_2 =====
CREATE PROC [dbo].[SP_VW_ATTENDANCE_SEARCH_2]
(@CRITERIA VARCHAR(50)
,@CLAIM_NO VARCHAR(50)
, @FOLDER_NO VARCHAR(50)
, @CARD_NO VARCHAR(50)
,@ACCREDITOR_ID INT
, @PAYMENT_MODE_ID SMALLINT
,@BEGIN_DT DATE
, @ENDING_DT DATE
, @OPD_IPD_ID TINYINT
, @ATTENDANCE_DATE_TYPE TINYINT
)
AS
BEGIN
	IF (@CRITERIA = 'CLAIM_NO')
	BEGIN
		SELECT  * FROM VW_Attendance_2
		WHERE CONVERT(VARCHAR(50),ATTENDANCE_ID) = @CLAIM_NO
		order by Attendance_ID desc
	END

	IF (@CRITERIA = 'FOLDER_NO')
	BEGIN
		SELECT * FROM VW_Attendance_2
		WHERE Folder_No = @FOLDER_NO
		order by Attendance_ID desc 
	END

	IF (@CRITERIA = 'CARD_NO')
	BEGIN
		SELECT * FROM VW_Attendance_2
		WHERE Card_No = @CARD_NO
		order by Attendance_ID desc
	END
	
	IF (@CRITERIA = 'ACCREDITOR')
	BEGIN
		IF (@ATTENDANCE_DATE_TYPE = 1)
		BEGIN
			SELECT * FROM VW_Attendance_2
			WHERE Accreditor_ID = @ACCREDITOR_ID
			AND (CASE @OPD_IPD_ID WHEN 0 THEN 0 ELSE OPD_IPD_ID END )=  @OPD_IPD_ID
			AND Start_Dt BETWEEN @BEGIN_DT AND @ENDING_DT
			order by Attendance_ID desc
		END

		IF (@ATTENDANCE_DATE_TYPE = 2)
		BEGIN
			SELECT * FROM VW_Attendance_2
			WHERE Accreditor_ID = @ACCREDITOR_ID
			AND (CASE @OPD_IPD_ID WHEN 0 THEN 0 ELSE OPD_IPD_ID END )=  @OPD_IPD_ID
			AND End_Dt BETWEEN @BEGIN_DT AND @ENDING_DT
			order by Attendance_ID desc
		END
		
		IF (@ATTENDANCE_DATE_TYPE = 3)
		BEGIN
			SELECT * FROM VW_Attendance_2
			WHERE Accreditor_ID = @ACCREDITOR_ID
			AND (CASE @OPD_IPD_ID WHEN 0 THEN 0 ELSE OPD_IPD_ID END )=  @OPD_IPD_ID
			AND Attendance_ID IN
			(SELECT Attendance_ID FROM Attendance_Visits WHERE VISIT_DT BETWEEN @BEGIN_DT AND @ENDING_DT)
			order by Attendance_ID desc
		END
	END
	
	
	IF (@CRITERIA = 'PAYMENT_MODE')
	BEGIN
		IF (@ATTENDANCE_DATE_TYPE = 1)
		BEGIN
			SELECT * FROM VW_Attendance_2
			WHERE Billing_Module_ID = @PAYMENT_MODE_ID
			AND (CASE @OPD_IPD_ID WHEN 0 THEN 0 ELSE OPD_IPD_ID END )=  @OPD_IPD_ID
			AND Start_Dt BETWEEN @BEGIN_DT AND @ENDING_DT
			order by Attendance_ID desc
		END

		IF (@ATTENDANCE_DATE_TYPE = 2)
		BEGIN
			SELECT * FROM VW_Attendance_2
			WHERE Billing_Module_ID = @PAYMENT_MODE_ID
			AND (CASE @OPD_IPD_ID WHEN 0 THEN 0 ELSE OPD_IPD_ID END )=  @OPD_IPD_ID
			AND End_Dt BETWEEN @BEGIN_DT AND @ENDING_DT
			order by Attendance_ID desc
		END
		
		IF (@ATTENDANCE_DATE_TYPE = 3)
		BEGIN
			SELECT * FROM VW_Attendance_2
			WHERE Billing_Module_ID = @PAYMENT_MODE_ID
			AND (CASE @OPD_IPD_ID WHEN 0 THEN 0 ELSE OPD_IPD_ID END )=  @OPD_IPD_ID
			AND Attendance_ID IN
			(SELECT Attendance_ID FROM Attendance_Visits WHERE VISIT_DT BETWEEN @BEGIN_DT AND @ENDING_DT)
			order by Attendance_ID desc
		END
	END

	IF (@CRITERIA = 'DATEONLY')
	BEGIN
		IF (@ATTENDANCE_DATE_TYPE = 1)
		BEGIN
			SELECT * FROM VW_Attendance_2
			WHERE (CASE @OPD_IPD_ID WHEN 0 THEN 0 ELSE OPD_IPD_ID END )=  @OPD_IPD_ID
			AND Start_Dt BETWEEN @BEGIN_DT AND @ENDING_DT
			order by Attendance_ID desc
		END

		IF (@ATTENDANCE_DATE_TYPE = 2)
		BEGIN
			SELECT * FROM VW_Attendance_2
			WHERE (CASE @OPD_IPD_ID WHEN 0 THEN 0 ELSE OPD_IPD_ID END )=  @OPD_IPD_ID
			AND End_Dt BETWEEN @BEGIN_DT AND @ENDING_DT
			order by Attendance_ID desc
		END
		
		IF (@ATTENDANCE_DATE_TYPE = 3)
		BEGIN
			SELECT * FROM VW_Attendance_2
			WHERE (CASE @OPD_IPD_ID WHEN 0 THEN 0 ELSE OPD_IPD_ID END )=  @OPD_IPD_ID
			AND Attendance_ID IN
			(SELECT Attendance_ID FROM Attendance_Visits WHERE VISIT_DT BETWEEN @BEGIN_DT AND @ENDING_DT)
			order by Attendance_ID desc
		END
	END
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ATTENDANCE_TOTALS =====

CREATE PROC SP_VW_ATTENDANCE_TOTALS
(@ATTENDANCE_ID BIGINT)
AS
SELECT
	 Attendance_ID		= Attendance_ID
	,Amt_Product		= Amt_Product
	,Amt_Service		= DBO.FORMAT_MONEY(Amt_Service,0)
	
	,Amt_Total			= DBO.FORMAT_MONEY(Amt_Total,0)
	,Amt_Patient		= DBO.FORMAT_MONEY(Amt_Patient,0)
	,Amt_Accreditor		= DBO.FORMAT_MONEY(Amt_Accreditor,0)
	
	,Amt_Lab_Total		= DBO.FORMAT_MONEY(Amt_Lab_Total,0)
	,Amt_Lab_Patient	= DBO.FORMAT_MONEY(Amt_Lab_Patient,0)
	,Amt_Lab_Accreditor	= DBO.FORMAT_MONEY(Amt_Lab_Accreditor,0)
	
	,Amt_Proc_Total		= DBO.FORMAT_MONEY(Amt_Proc_Total,0)
	,Amt_Proc_Patient	= DBO.FORMAT_MONEY(Amt_Proc_Patient,0)
	,Amt_Proc_Accreditor = DBO.FORMAT_MONEY(Amt_Proc_Accreditor,0)
	
	,Amt_Misc_Total		 = DBO.FORMAT_MONEY(Amt_Misc_Total,0)
	,Amt_Misc_Patient	 = DBO.FORMAT_MONEY(Amt_Misc_Patient,0)
	,Amt_Misc_Accreditor = DBO.FORMAT_MONEY(Amt_Misc_Accreditor,0)
	
	,Amt_Diag_Total		 = DBO.FORMAT_MONEY(Amt_Diag_Total,0)
	,Amt_Diag_Patient	 = DBO.FORMAT_MONEY(Amt_Diag_Patient,0)
	,Amt_Diag_Accreditor = DBO.FORMAT_MONEY(Amt_Diag_Accreditor,0)
	
	,Amt_Prod_Total		 = DBO.FORMAT_MONEY(Amt_Prod_Total,0)
	,Amt_Prod_Patient	 = DBO.FORMAT_MONEY(Amt_Prod_Patient,0)
	,Amt_Prod_Accreditor = DBO.FORMAT_MONEY(Amt_Prod_Accreditor,0)
	
FROM Attendance
WHERE Attendance_ID = @ATTENDANCE_ID
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ATTENDANCE_VISITS =====

CREATE PROC [dbo].[SP_VW_ATTENDANCE_VISITS]
(@ATTENDANCE_ID BIGINT)
AS
SELECT
	 Visit_ID
	,Number = ROW_NUMBER() OVER(ORDER BY V.VISIT_DT)
	,Description = DBO.Number_To_Position(ROW_NUMBER() OVER(ORDER BY V.VISIT_DT)) + ' Visit'
	,Date = DBO.Format_DateTime(V.VISIT_DT, 'DDD DD MMM, YYYY')
	,Time = DBO.Format_DateTime(V.VISIT_TM,'hh:mm Tt')
	,Venue = B.Name
	,Branch = v.Create_By + ' / ' + DBO.Format_DateTime(V.Create_Dt, 'DDD DD MMM, YYYY @ hh:mm tt')
FROM Attendance_Visits V, Facility_Branches B
WHERE V.Branch_ID = B.Branch_ID
AND V.Attendance_ID = @ATTENDANCE_ID
ORDER BY V.Visit_Dt



GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_ATTENDANCE_SERVICE =====


CREATE PROC [dbo].[SP_VW_AVAILABLE_ATTENDANCE_SERVICE]
(@ATTENDANCE_ID BIGINT, @GROUP_ID TINYINT, @SEARCH VARCHAR(50))
AS
BEGIN
	DECLARE @TARIFF_CODE_ID SMALLINT, @DATE DATE
	SELECT 
		 @TARIFF_CODE_ID = TARIFF_CODE_ID 
		,@DATE = START_DT
	FROM Attendance 
	WHERE Attendance_ID = @ATTENDANCE_ID
	
	SELECT
		Service_ID
		,Code
		,Description
		,Price = DBO.Format_Money(AMT,0)
		,Tariff = Tariff_Desc
		,Category = Category_Desc
	FROM DBO.FN_Service_List(@TARIFF_CODE_ID,@DATE)
	WHERE Group_ID = @GROUP_ID
	AND Service_ID NOT IN
	(SELECT 
		Service_ID 
	FROM Attendance_Service
	WHERE Attendance_ID = @ATTENDANCE_ID)
	AND (Description LIKE '%' + @SEARCH + '%'
		 OR Code LIKE '%' + @SEARCH + '%'
		)
END




GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_BRANCHES =====
CREATE PROC SP_VW_AVAILABLE_BRANCHES
(@FACILITY_ID INT = 0)
AS
SELECT BRANCH_ID, NAME
FROM Facility_Branches
WHERE Facility_ID = @FACILITY_ID
UNION ALL
SELECT
 BRANCH_ID = 0
,NAME = '< All / Any Branch >'

ORDER BY 1

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_DIAGNOSIS_BY_ATTENDANCE_ID =====
CREATE PROC [dbo].[SP_VW_AVAILABLE_DIAGNOSIS_BY_ATTENDANCE_ID]
(@ATTENDANCE_ID BIGINT, @SEARCH VARCHAR(50))
AS
BEGIN
	DECLARE @TARIFF_CODE_ID SMALLINT, @DATE DATE, @ac char(1)
	SELECT 
		 @TARIFF_CODE_ID = a.Tariff_Code_ID
		,@DATE = a.Start_Dt
		,@ac = (case when DATEDIFF(year, p.Birth_Dt, a.Start_Dt) < 12 then 'C' else 'A' end)
	from Attendance a, Patients p
	where a.Patient_ID = p.Patient_ID
	and a.Attendance_ID = @ATTENDANCE_ID
	
	SELECT * FROM DBO.FN_Diagnosis_List(@TARIFF_CODE_ID, @DATE)
	WHERE GDRG like '%'+ @ac
	and Diagnosis_ID NOT IN
	(SELECT 
		Diagnosis_ID 
	FROM Attendance_Diagnosis
	WHERE Attendance_ID = @ATTENDANCE_ID)
	AND (Diagnosis LIKE '%' + @SEARCH + '%'
		 OR GDRG LIKE '%' + @SEARCH + '%'
		 OR ICD LIKE '%' + @SEARCH + '%'
		)
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_FACILITIES =====

CREATE PROC SP_VW_AVAILABLE_FACILITIES
AS
SELECT 
	 Facility_ID
	,Name 
FROM Facility
UNION ALL

SELECT 
	 Facility_ID = 0
	,Name = '< All / Any Facility >'
ORDER BY 1

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_INVOICE_ITEMS =====
CREATE PROC SP_VW_AVAILABLE_INVOICE_ITEMS
(@INVOICE_ID BIGINT, @SEARCH VARCHAR(50))
AS
BEGIN

	SELECT
		 Product_Package_ID = PP.Product_Package_ID 
		,Description = PT.CODE + ' - ' + PT.Name + (CASE P.Qty WHEN 1 THEN '' ELSE  ' ' + P.Description END)
		,Code		 = PT.Code
		,Pack_Qty	 = DBO.Format_Qty(P.Qty)
	FROM Product_Types PT, Product_Packages PP, Packages P
	WHERE PT.Product_Type_ID = PP.Product_Type_ID
	AND PP.Package_ID = P.Package_ID
	AND PP.Product_Package_ID NOT IN (SELECT Product_Package_ID FROM Invoice_Items WHERE Invoice_ID = @INVOICE_ID)
	AND ((PT.CODE LIKE '%' + @SEARCH + '%') OR (PT.Name LIKE '%' + @SEARCH + '%'))
	
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_PRODUCTS_BY_INVOICE_ITEM =====
CREATE PROC SP_VW_AVAILABLE_PRODUCTS_BY_INVOICE_ITEM
(@INVOICE_ITEM_ID BIGINT, @SOURCE_QTY INT)
AS
BEGIN
DECLARE @PRODUCT_PACKAGE_ID INT

	SELECT 
		@PRODUCT_PACKAGE_ID = Product_Package_ID 
	FROM INVOICE_ITEMS
	WHERE INVOICE_ITEM_ID = @INVOICE_ITEM_ID

	SELECT 
		 Product_Package_ID = PP.Product_Package_ID
		,Description = '(' + P.Description + ') ' + PT.Name 
		,Package = P.Description
		,Pack_Qty = DBO.FORMAT_QTY(PP.Qty)
		,Convert_Qty = DBO.FORMAT_QTY(dbo.Invoice_Item_ID_Qty_Convert(@INVOICE_ITEM_ID,PP.Product_Package_ID,@SOURCE_QTY))
		,Qty_Left = DBO.FORMAT_QTY(dbo.Product_Package_ID_Qty_Left(DBO.My_WareHouse_ID(),PP.Product_Package_ID))
	FROM Product_Types PT, Product_Packages PP, Packages P
	WHERE PT.Product_Type_ID = PP.Product_Type_ID
	AND PP.Package_ID = P.Package_ID
	AND PP.Product_Package_ID != @PRODUCT_PACKAGE_ID
	AND PT.Product_Type_ID IN
	(
	SELECT PT.Product_Type_ID
	FROM Product_Types PT, Product_Packages PP
	WHERE PT.Product_Type_ID =  PP.Product_Type_ID
	AND PP.Product_Package_ID = @PRODUCT_PACKAGE_ID
	)
END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_TRAN_LOG_ITEMS =====


CREATE PROC [dbo].[SP_VW_AVAILABLE_TRAN_LOG_ITEMS]
(@TRAN_LOG_ID BIGINT, @SEARCH VARCHAR(50))
AS
BEGIN
	SELECT TOP 8
		 Invoice_Item_ID
		,Description = Product_Name
		,Qty = dbo.Format_Qty(WareHouse_Qty)
		,Unit_Price = DBO.Format_Money(Unit_Amt,0)
		,Amount = DBO.Format_Money(WareHouse_Amt,0)
		,Expiry = DBO.Format_DateTime(EXPIRY_DT, 'DD-MMM-yyyy')
		,Part_No = Part_No
		,Invoice_No = Invoice_No
	FROM fn_inventory_stock(dbo.My_WareHouse_ID())
	WHERE Invoice_Item_ID NOT IN
	(
		SELECT Invoice_Item_ID 
		FROM Item_Tran_Details 
		WHERE Tran_Log_ID = @TRAN_LOG_ID
		UNION ALL
		SELECT Invoice_Item_ID 
		FROM Item_Tran_Details_2
		WHERE Tran_Log_ID = @TRAN_LOG_ID
		
		)
	AND ((Product_Name LIKE '%' + @SEARCH + '%')
		 OR (Part_No LIKE '%' + @SEARCH + '%')
		 OR (Invoice_No LIKE '%' + @SEARCH + '%')
		)
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_TRAN_LOG_ITEMS_2 =====



CREATE PROC [dbo].[SP_VW_AVAILABLE_TRAN_LOG_ITEMS_2]
(@TRAN_LOG_ID BIGINT, @SEARCH VARCHAR(50) = '', @ISSUE_DT DATE = null)
AS
BEGIN
	SELECT top 20
		 Invoice_Item_ID = d.invoice_item_id
		,Description = pt.Name
		,Issue_Size =  p.Description
		,Qty = dbo.Format_Qty(d.qty)
		,Unit_Price = DBO.Format_Money(DBO.Product_Cost_By_Date(d.Product_Package_ID, T.TARIFF_CODE_ID,CONVERT(DATE,T.Create_Dt)),0)
		,Amount = DBO.Format_Money(d.amt,0)
		,Expiry = DBO.Format_DateTime(iv.EXPIRY_DT, 'DD-MMM-yyyy')
		,Part_No = iv.Part_No
		,Invoice_No = v.Invoice_No
	FROM inventory_batch_display d, Invoice_Items iv, Invoice v, Product_Packages pp, Product_Types pt, Packages p
	, Item_Tran_Log T
	where d.invoice_item_id = iv.Invoice_Item_ID
	and iv.Invoice_ID = v.Invoice_ID
	and d.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and d.qty > 0
	and d.warehouse_id = dbo.My_WareHouse_ID()
	and t.Tran_Log_ID = @TRAN_LOG_ID
	and d.Invoice_Item_ID NOT IN
		(SELECT Invoice_Item_ID 
		FROM Item_Tran_Details 
		WHERE Tran_Log_ID = @TRAN_LOG_ID
		AND Issue_Dt = @ISSUE_DT
		AND WareHouse_ID = DBO.My_WareHouse_ID()
			UNION ALL
		SELECT Invoice_Item_ID 
		FROM Item_Tran_Details_2
		WHERE Tran_Log_ID = @TRAN_LOG_ID
		AND Issue_Dt = @ISSUE_DT
		AND WareHouse_ID = DBO.My_WareHouse_ID())
	AND ((pt.Name LIKE '%' + @SEARCH + '%')
		 OR (Part_No LIKE '%' + @SEARCH + '%')
		 OR (Invoice_No LIKE '%' + @SEARCH + '%')
		)
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_TRANSFER_STATUS =====

CREATE PROC SP_VW_AVAILABLE_TRANSFER_STATUS
(@TRANSFER_ID BIGINT)
AS
BEGIN
	SELECT 
		 Status_ID
		,Action_Desc  Description
	FROM Item_Transfer_Status
	WHERE Status_ID IN
	(SELECT S.Next_Status_ID 
	FROM Item_Transfer T, Item_Transfer_Status S 
	WHERE T.Status_ID = S.Status_ID 
	AND T.Transfer_ID = @TRANSFER_ID
	UNION
	SELECT S.Back_Status_ID 
	FROM Item_Transfer T, Item_Transfer_Status S 
	WHERE T.Status_ID = S.Status_ID 
	AND T.Transfer_ID = @TRANSFER_ID
	)
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_USER_BRANCHES =====
CREATE PROC [dbo].[SP_VW_AVAILABLE_USER_BRANCHES]
(@BRANCH_ID INT = 0)
AS

IF (@BRANCH_ID = 0)
BEGIN
	SELECT 
		 BRANCH_ID
		,NAME
	FROM Facility_Branches
END

IF (@BRANCH_ID != 0)
BEGIN
	SELECT 
		 BRANCH_ID
		,NAME
	FROM Facility_Branches
	WHERE Facility_ID = (SELECT Facility_ID FROM Facility_Branches WHERE Branch_ID = @BRANCH_ID)
	AND Branch_ID != @BRANCH_ID
	ORDER BY 1
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_USER_WAREHOUSES =====

CREATE PROC [SP_VW_AVAILABLE_USER_WAREHOUSES]
(@BRANCH_ID INT = 0, @WAREHOUSE_ID INT = 0)
AS
BEGIN
	SELECT 
		 WareHouse_ID
		,NAME
	FROM WareHouses
	WHERE Branch_ID = @BRANCH_ID
	AND WareHouse_ID ! = @WAREHOUSE_ID
	ORDER BY 1
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_AVAILABLE_WAREHOUSES =====

CREATE PROC SP_VW_AVAILABLE_WAREHOUSES
(@BRANCH_ID INT = 0)
AS
BEGIN
	SELECT 
		 WareHouse_ID
		,NAME
	FROM WareHouses
	WHERE Branch_ID = @BRANCH_ID
	UNION ALL
	SELECT
		 WareHouse_ID = 0
		,NAME = '< All / Any Warehouse >'
	ORDER BY 1
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_collection_totals =====

CREATE proc [dbo].[sp_vw_collection_totals]
(@begin_dt datetime, @end_dt datetime)
as
	select 
		 [user]			= dbo.ProperCase(h.Create_By)
		,description	= dbo.ProperCase(h.Create_By) 
						+ '  GHS' + dbo.format#(sum(j.value * h.amt),'#.##') 
						+ ' / ' +  dbo.format#(COUNT(1),'#') + ' Transactions'
		,trans			= COUNT(1)
		,amount			= sum(j.value * h.amt)
	from Patient_Pmt_History h, Payment_Journal j
	where h.Journal_ID = j.Journal_ID
	and h.branch_id = dbo.my_branch_id()
	and h.Create_Dt between @begin_dt and @end_dt
	group by h.Create_By

	union all

	select 
		 [user]			= '<All>'
		,description	= 'Summary' 
						+ ' GHS' + dbo.format#(sum(j.value * h.amt),'#.##') 
						+ ' / ' +  dbo.format#(COUNT(1),'#') + ' Transactions'
		,trans			= COUNT(1)
		,amount			= sum(j.value * h.amt)
	from Patient_Pmt_History h, Payment_Journal j
	where h.Journal_ID = j.Journal_ID
	and h.branch_id = dbo.my_branch_id()
	and h.Create_Dt between @begin_dt and @end_dt


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_COLLECTION_USERS =====

CREATE PROC SP_VW_COLLECTION_USERS
AS
SELECT 
	 UID = U.Name
	,Name = U.Name + ' @ ' + B.Name 
FROM VW_Users U, Facility_Branches B
WHERE U.Branch_ID = B.Branch_ID
AND U.Facility_ID = DBO.My_Facility_ID()
UNION ALL
SELECT 
	 UID = '0'
	,Name = '< All Users >'
	
ORDER BY UID
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_collections =====

CREATE proc [dbo].[sp_vw_collections]
(
	 @option_id	tinyint		= 0
	,@begin_dt	datetime
	,@end_dt	datetime
	,@user		sysname		= null
	,@id		bigint		= 0
)
as

begin

	declare  @pmt table(
						   pmt_id			int identity primary key
						  ,receipt_id		bigint not null
						  ,amt				decimal(20,6) not null default(0)
						  ,bal				decimal(20,6) not null default(0)
						)


	if (@option_id = 0)		---- User and Receipts
	begin
		insert into @pmt(
							   receipt_id
							  ,amt
						 )

		select
			   receipt_id	= h.Receipt_ID
			  ,amt			= j.Value * h.Amt 
		from Patient_Pmt_History h, Payment_Journal j
		where h.Journal_ID = j.Journal_ID
		and h.branch_id = dbo.my_branch_id()
		and (case @user when '<All>' then @user else h.Create_By end) = @user
		and h.Create_Dt between @begin_dt and @end_dt
		order by h.Create_Dt
	end


	if (@option_id = 1)		---- Single receipt
	begin
		insert into @pmt(
							   receipt_id
							  ,amt
						 )

		select
			   receipt_id	= h.Receipt_ID
			  ,amt			= j.Value * h.Amt 
		from Patient_Pmt_History h, Payment_Journal j
		where h.Journal_ID = j.Journal_ID
		and h.branch_id = dbo.my_branch_id()
		and h.Receipt_ID = @id
		order by h.Create_Dt
	end

	if (@option_id = 2)		---- between date range
	begin
		insert into @pmt(
							   receipt_id
							  ,amt
						 )

		select
			   receipt_id	= h.Receipt_ID
			  ,amt			= j.Value * h.Amt 
		from Patient_Pmt_History h, Payment_Journal j
		where h.Journal_ID = j.Journal_ID
		and h.branch_id = dbo.my_branch_id()
		and h.Create_Dt between @begin_dt and @end_dt
		order by h.Create_Dt
	end
	
	if (@option_id = 3)		---- attendance_id
	begin
		insert into @pmt(
							   receipt_id
							  ,amt
						 )

		select
			   receipt_id	= h.Receipt_ID
			  ,amt			= j.Value * h.Amt 
		from Patient_Pmt_History h, Payment_Journal j
		where h.Journal_ID = j.Journal_ID
		and h.branch_id = dbo.my_branch_id()
		and h.attendance_id = @id
		order by h.Create_Dt
	end	

	/* update running balances */
	update @pmt set
		bal = (select SUM(amt) from @pmt where pmt_id <= p.pmt_id)
	from @pmt p

	select 
		 receipt_id		= h.Receipt_ID
		,pay_date		= dbo.format$(h.Payment_Dt,'dd/MMM/yyyy')
		,pay_time		= dbo.format$(h.Payment_Tm, 'hh:mm tt')
		,description	= convert(varchar(150),j.Description
						  + ' ' +  (case h.add_description when 1 then  isnull('/' + h.Description,'') else '' end)
							)
		,amt			= dbo.format#(m.amt,'#.##')
		,bal			= dbo.format#(m.bal,'#.##')
		,folder			= p.Folder_No
		,attendance_id	= h.attendance_id
		,name			= convert(varchar(20),p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + Last_Name)
		,create_by		= p.Create_by
		,create_dt		= dbo.format$(p.Create_Dt,'dd/MM/yyy hh:mm tt')
		,longdesc		= CONVERT(varchar(500),
						  '(' + p.Folder_No + ')' 
						  + convert(varchar(20),p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + Last_Name)
						  + ' ' + j.Description
						  + ' ' +  (case h.add_description when 1 then  isnull('/' + h.Description,'') else '' end)
							)
		,dr				= (case when j.Value < 0 then dbo.format#(abs(m.amt),'#.##') else '' end)
		,cr				= (case when j.Value > 0 then dbo.format#(abs(m.amt),'#.##') else '' end)
		,cashier		= isnull(dbo.propercase(h.Create_By),'')
	from @pmt m, Patient_Pmt_History h, Payment_Journal j, Patients p
	where m.receipt_id = h.Receipt_ID
	and h.Journal_ID = j.Journal_ID
	and h.Patient_ID = p.Patient_ID
	order by m.receipt_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_INVENTORY_HISTORY_BY_INVOICE_ITEM_ID =====
CREATE proc [dbo].[SP_VW_INVENTORY_HISTORY_BY_INVOICE_ITEM_ID]
(@INVOICE_ITEM_ID BIGINT, @BEGIN_DT DATE, @END_DT DATE, @SEARCH VARCHAR(100), @WAREHOUSE_ID INT = -1)
as
begin
	declare @open_qty int, @open_detail_log_id bigint

	SELECT @WAREHOUSE_ID = (CASE WHEN @WAREHOUSE_ID = -1 THEN DBO.My_WareHouse_ID() ELSE @WAREHOUSE_ID END)

	select 
		@open_detail_log_id  = max(detail_log_id) 
	from inventory 
	where Invoice_Item_ID = @INVOICE_ITEM_ID
	and (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID 
	and [date] < @begin_Dt

	set @open_detail_log_id =  isnull(@open_detail_log_id, 0)

	select 
		@open_qty = sum(qty)
	from inventory
	where Invoice_Item_ID = @INVOICE_ITEM_ID
	and (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID 
	and detail_log_id <= @open_detail_log_id
	
	select @open_qty = ISNULL(@open_qty,0)
	
	select
		 ID = 0
		,Description =  'Quantity Left as at begining of ' + DBO.Format_DateTime(@BEGIN_DT,'DDD DD MMM, yyyy')
		,SN = null
		,Qty = null
		,Unit_Price = null
		,Amount = null
		,Create_By	= null
		,created_date =  null
		,created_time = null
		,created_user = null
		,[added] = null
		,[deduct] = null
		,[qtyleft] = dbo.Format_Qty(@open_qty)
	
	union all
	
	SELECT 
		 ID = v.Detail_Log_ID
		,Description =  convert(varchar(100), v.Description)
		,SN = Part_No
		,Qty = DBO.FORMAT_QTY(v.Qty)
		,Unit_Price = DBO.Format_Money(Unit_Amt,0)
		,Amount = DBO.Format_Money(Amt,0)
		,Create_By	= v.create_by + ' @ ' + DBO.Format_DateTime(CREATE_DT,'DD MMM, yy hh:mm TT')
		,created_date =  DBO.Format_DateTime(CREATE_DT,'DDD DD-MMM-yyyy')
		,created_time = DBO.Format_DateTime(CREATE_DT,'hh:mm TT')
		,created_user = dbo.ProperCase(v.create_by)
		,[add] = (case when v.effect >= 0 then DBO.FORMAT_QTY(v.Qty) else null end)
		,[deduct] = (case when v.effect < 0 then DBO.FORMAT_QTY(abs(v.Qty)) else null end)
		,[qtyleft] = DBO.FORMAT_QTY(isnull((select SUM(effect * qty)
					 from inventory  
					 where Invoice_Item_ID = @INVOICE_ITEM_ID
					 and (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID 
					 and Detail_Log_ID <= v.Detail_Log_ID
					),0))
	FROM inventory v, Invoice_Items ii
	WHERE v.Invoice_Item_ID = ii.Invoice_Item_ID 
	and v.invoice_item_id= @INVOICE_ITEM_ID
	AND (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE v.WareHouse_ID END) = @WAREHOUSE_ID 
	AND CONVERT(DATE, Create_Dt) BETWEEN @BEGIN_DT AND @END_DT
	AND (Description LIKE '%' + @SEARCH + '%' )
	ORDER BY ID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_INVENTORY_HISTORY_BY_PRODUCT_PACKAGE_ID =====

CREATE proc [dbo].[SP_VW_INVENTORY_HISTORY_BY_PRODUCT_PACKAGE_ID]
(@PRODUCT_PACKAGE_ID INT, @BEGIN_DT DATE
, @END_DT DATE, @SEARCH VARCHAR(100)
, @WAREHOUSE_ID INT = -1)
AS
BEGIN
	declare @open_qty int = 0, @open_detail_log_id bigint


	select @WAREHOUSE_ID = (CASE WHEN @WAREHOUSE_ID = -1 THEN DBO.My_WareHouse_ID() ELSE @WAREHOUSE_ID END)

	select 
		@open_detail_log_id  = max(detail_log_id) 
	from inventory 
	where Product_Package_ID = @PRODUCT_PACKAGE_ID
	and (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID 
	and [date] < @begin_Dt


	set @open_detail_log_id =  isnull(@open_detail_log_id, 0)
	
	select 
		@open_qty = sum(effect * qty)
	from inventory
	where Product_Package_ID = @PRODUCT_PACKAGE_ID
	and (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID 
	and detail_log_id <= @open_detail_log_id

	select @open_qty = ISNULL(@open_qty,0)

	select
		 ID = 0
		,Description =  'Quantity Left as at begining of ' + DBO.Format_DateTime(@BEGIN_DT,'DDD DD MMM, yyyy')
		,SN = null
		,Qty = null
		,Unit_Price = null
		,Amount = null
		,Create_By	= null
		,created_date =  null
		,created_time = null
		,created_user = null
		,[add] = null
		,[deduct] = null
		,[qtyleft] = dbo.Format_Qty(@open_qty)
	
	union all
	
	select
		 ID = v.Detail_Log_ID
		,Description =  convert(varchar(100), Description)
		,SN = ii.Part_No
		,Qty = DBO.FORMAT_QTY(v.effect * v.Qty)
		,Unit_Price = DBO.Format_Money(abs(v.rate),0)
		,Amount = DBO.Format_Money(abs(v.Amt),0)
		,Create_By	= v.Create_By + ' @ ' + DBO.Format_DateTime(v.create_date,'DD MMM, yy hh:mm TT')
		,created_date =  DBO.Format_DateTime(v.date,'DDD DD-MMM-yyyy')
		,created_time = DBO.Format_DateTime(v.create_date,'hh:mm TT')
		,created_user = dbo.ProperCase(v.create_by)
		,[add] = (case when v.effect >= 0 then DBO.FORMAT_QTY(v.Qty) else null end)
		,[deduct] = (case when v.effect < 0 then DBO.FORMAT_QTY(abs(v.Qty)) else null end)
		,[qtyleft] = DBO.FORMAT_QTY(isnull((select SUM(effect * qty)
					 from inventory 
					 where Product_Package_ID = @PRODUCT_PACKAGE_ID
					 and (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID 
					 and Detail_Log_ID <= v.Detail_Log_ID
					),0))
	FROM inventory v, Invoice_Items ii
	WHERE v.invoice_item_id = ii.Invoice_Item_ID
	and v.Product_Package_ID = @PRODUCT_PACKAGE_ID
	AND (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE v.WareHouse_ID END) = @WAREHOUSE_ID 
	AND v.date BETWEEN @BEGIN_DT AND @END_DT
	AND (Description LIKE '%' + @SEARCH + '%' )
	order by id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_INVENTORY_HISTORY_BY_WAREHOUSE_ID =====
CREATE PROC SP_VW_INVENTORY_HISTORY_BY_WAREHOUSE_ID
(@BEGIN_DT DATE, @END_DT DATE, @SEARCH VARCHAR(100), @WAREHOUSE_ID INT = -1)
AS
BEGIN
SELECT @WAREHOUSE_ID = (CASE WHEN @WAREHOUSE_ID = -1 THEN DBO.My_WareHouse_ID() ELSE @WAREHOUSE_ID END)

	SELECT 
		 ID = Detail_Log_ID
		,SN = Part_No
		,Item = Product_Name
		,Issue_Size = Issue_Size
		,Qty = DBO.FORMAT_QTY(Qty)
		,Unit_Price = DBO.Format_Money(Unit_Amt,0)
		,Amount = DBO.Format_Money(Amt,0)
		,Description =  Description
		,Create_By	= Create_By + ' @ ' + DBO.Format_DateTime(CREATE_DT,'DD MMM, yy hh:mm TT')
	FROM VW_Inventory
	WHERE (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE WareHouse_ID END) = @WAREHOUSE_ID 
	AND CONVERT(DATE, Create_Dt) BETWEEN @BEGIN_DT AND @END_DT
	ORDER BY Detail_Log_ID
END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_INVOICE_BY_ID =====
CREATE PROC SP_VW_INVOICE_BY_ID
(@INVOICE_ID BIGINT)
AS
BEGIN
	SELECT * FROM VW_INVOICE
	WHERE Invoice_ID = @INVOICE_ID
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_INVOICE_BY_SEARCH =====
CREATE PROC [dbo].[SP_VW_INVOICE_BY_SEARCH]
(
 @SEARCH_CRITERIA VARCHAR(50), @SEARCH VARCHAR(50)
,@SUPPLIER_ID INT = 0, @STATUS_ID SMALLINT = 0
,@START_DT DATE, @END_DT DATE, @ADD_DATE BIT = 0
,@DATE_TYPE VARCHAR(50) = 'EXPECTED_DT'
)
AS
BEGIN
	IF (@SEARCH_CRITERIA = 'INVOICE_NO')
	BEGIN
		SELECT TOP 100 * FROM VW_INVOICE_1
		WHERE Invoice_No LIKE '%' + @SEARCH + '%'
		order by Invoice_ID desc
	END
	
	IF (@SEARCH_CRITERIA = 'OTHER')
	BEGIN
		SELECT * FROM VW_INVOICE_1
		WHERE Invoice_ID IN 
		(SELECT 
			Invoice_ID 
		 FROM Invoice 
		 WHERE (CASE @SUPPLIER_ID WHEN 0 THEN 0 ELSE Supplier_ID END) = @SUPPLIER_ID
		 AND (CASE @STATUS_ID WHEN 0 THEN 0 ELSE Status_ID END) = @STATUS_ID
		 AND (CASE @ADD_DATE WHEN 0 THEN DBO.Today() ELSE (CASE @DATE_TYPE WHEN 'EXPECTED_DT' THEN Expected_Dt WHEN 'SUBMITED_DT' THEN Submited_Dt WHEN 'SUPPLY_DT' THEN Supply_Dt END) END) BETWEEN 
		 (CASE @ADD_DATE WHEN 0 THEN DBO.Today() ELSE @START_DT END) AND (CASE @ADD_DATE WHEN 0 THEN DBO.Today() ELSE @END_DT END)
		)
		order by Invoice_ID desc
	END
	
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_INVOICE_ITEM_DETAILS =====

CREATE PROC SP_VW_INVOICE_ITEM_DETAILS
(@INVOICE_ITEM_ID BIGINT)
AS
BEGIN
DECLARE @PRODUCT_PACKAGE_ID INT

	SELECT 
		@PRODUCT_PACKAGE_ID = Product_Package_ID 
	FROM INVOICE_ITEMS
	WHERE INVOICE_ITEM_ID = @INVOICE_ITEM_ID

	SELECT 
		 Product_Package_ID = PP.Product_Package_ID
		,Description = '(' + P.Description + ') ' + PT.Name 
		,Package = P.Description
		,Pack_Qty = DBO.FORMAT_QTY(PP.Qty)
		,Qty_Left = DBO.FORMAT_QTY(dbo.Invoice_Item_Qty_Left(DBO.My_WareHouse_ID(),@INVOICE_ITEM_ID))
	FROM Product_Types PT, Product_Packages PP, Packages P
	WHERE PT.Product_Type_ID = PP.Product_Type_ID
	AND PP.Package_ID = P.Package_ID
	AND PP.Product_Package_ID = @PRODUCT_PACKAGE_ID

END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_INVOICE_ITEMS =====


CREATE PROC [dbo].[SP_VW_INVOICE_ITEMS]
(@INVOICE_ID BIGINT, @SEARCH VARCHAR(50))
AS
BEGIN
	SELECT 
		 ID = I.Invoice_Item_ID
		,Serial_No = I.Part_No
		,Product = PT.Name + ' (' + P.Description + ')'
		,Qty	=  DBO.Format_Qty(I.Qty)
		,Unit_Amt = DBO.FORMAT_MONEY(I.Unit_Amt,0)
		,Amount = DBO.FORMAT_MONEY(I.Net_Amt,0)
		,Expiry_Dt = dbo.Format_Date(I.Expiry_Dt,'dd-MMM-yyyy')
		,Detail_Log_ID = I.Detail_Log_ID
		,Barcode	= I.Barcode
	FROM Invoice_Items I, Product_Packages PP,Packages P, Product_Types PT
	WHERE I.Product_Package_ID =  PP.Product_Package_ID
	AND PP.Package_ID = P.Package_ID
	AND PP.Product_Type_ID = PT.Product_Type_ID
	AND I.Invoice_ID = @INVOICE_ID
	AND ((PT.Name LIKE '%' + @SEARCH + '%') OR (P.Description LIKE '%' + @SEARCH + '%') )
	ORDER BY PT.Name
END




GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ITEM_TRANSFER =====

CREATE PROC [dbo].[SP_VW_ITEM_TRANSFER]
(@IS_ARCHIVED BIT, @OUT_IN TINYINT = 3 , @STATUS_ID SMALLINT,@SEARCH VARCHAR(50) = '')
AS
BEGIN
	SELECT 
		* 
	FROM VW_Item_Transfer
	WHERE Transfer_ID IN 
	(
	SELECT 
		Transfer_ID 
	FROM Item_Transfer 
	WHERE Is_Archived = @IS_ARCHIVED
	AND (CASE @OUT_IN WHEN 3 THEN 3 ELSE Out_In END) = @OUT_IN
	AND (CASE @STATUS_ID WHEN 0 THEN 0 ELSE STATUS_ID END) = @STATUS_ID
	AND ((Description LIKE '%' + @SEARCH + '%') 
		OR (CONVERT(VARCHAR(MAX),TRANSFER_ID) LIKE '%' + @SEARCH + '%')
		)
	)
	ORDER BY Transfer_ID DESC
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_ACCREDITOR_STATUS =====
CREATE PROC SP_VW_LIST_ACCREDITOR_STATUS
AS
SELECT Status_ID, Description FROM Accreditor_Status
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_ACCREDITOR_TYPES =====

CREATE PROC SP_VW_LIST_ACCREDITOR_TYPES
AS
SELECT Types_ID, Description FROM Accreditor_Types
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_ACCREDITORS =====
CREATE PROC SP_VW_LIST_ACCREDITORS
AS
SELECT Accreditor_ID, Name 
FROM ACCREDITORS
ORDER BY Name
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_ATTENDANCE_DATE_TYPES =====
CREATE PROC SP_VW_LIST_Attendance_Date_Types
AS
SELECT * FROM Attendance_Date_Types
ORDER BY 1
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_ATTENDANCE_TYPES =====
CREATE PROC SP_VW_LIST_ATTENDANCE_TYPES
AS
SELECT Attendance_Type_ID, Description FROM Attendance_Types
ORDER BY Description
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_BILLING_MODES =====
CREATE PROC SP_VW_LIST_BILLING_MODES
AS
BEGIN
SELECT
 Billing_Module_ID, Name
FROM Billing_Modules
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_BLOOD_GROUPS =====
CREATE PROC SP_VW_LIST_BLOOD_GROUPS
AS
BEGIN
SELECT Blood_Group_ID, Description FROM Blood_Groups
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_BRANCHES =====
CREATE PROC SP_VW_LIST_BRANCHES
AS
SELECT BRANCH_ID, NAME
FROM Facility_Branches
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_BRANDS =====
CREATE PROC SP_VW_LIST_BRANDS
AS
BEGIN
SELECT Brand_ID, Name FROM Product_Brands
ORDER BY 1
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_CARD_STATUS =====
CREATE PROC SP_VW_LIST_CARD_STATUS
AS
SELECT 
	 Status_ID
	,Description
FROM Card_Status
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_COUNTRYS =====

CREATE PROC SP_VW_LIST_COUNTRYS
AS
SELECT Country_ID, Name FROM Countrys
ORDER BY Name
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_DATE_TYPES =====
CREATE PROC SP_VW_LIST_DATE_TYPES
AS
SELECT * FROM Date_Types
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_EDUCATION_LEVEL =====

CREATE PROC SP_VW_LIST_EDUCATION_LEVEL
AS
BEGIN
SELECT Education_Level_ID, Description FROM Education_Level
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_FACILITY_TYPES =====
CREATE PROC SP_VW_LIST_FACILITY_TYPES
AS
SELECT Types_ID, Description FROM Facility_Types
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_FACILITY_TYPES_2 =====

CREATE PROC SP_VW_LIST_FACILITY_TYPES_2
AS
SELECT Types_ID, Description FROM Facility_Types
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_FINGERS =====
CREATE PROC SP_VW_LIST_FINGERS
AS
BEGIN
	SELECT Finger_ID, Description
	FROM Fingers
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_GENDER =====
CREATE PROC SP_VW_LIST_GENDER
AS
SELECT GENDER_ID, DESCRIPTION
FROM Gender

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_INVOICE_STATUS =====
CREATE PROC SP_VW_LIST_INVOICE_STATUS
AS
SELECT Status_ID, Description
 FROM Invoice_Status
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_ITEM_TRANSFER_OUT_IN =====
CREATE PROC SP_VW_LIST_ITEM_TRANSFER_OUT_IN
AS
SELECT OI_ID,Description FROM Item_Transfer_Out_In
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_ITEM_TRANSFER_STATUS =====

CREATE PROC SP_VW_LIST_ITEM_TRANSFER_STATUS
AS
SELECT 
	 Status_ID
	,Description
FROM Item_Transfer_Status
UNION ALL
SELECT 
	 Status_ID = 0 
	,Description = '< Any Status >'
 ORDER BY Status_ID
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_MANUFACTURES =====
CREATE PROC SP_VW_LIST_MANUFACTURES
AS
BEGIN
SELECT Manufacturer_ID, Name FROM Manufacturers
ORDER BY Name
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_MARITAL_STATUS =====
CREATE PROC SP_VW_LIST_MARITAL_STATUS
AS
BEGIN
SELECT Marital_Status_ID, Description FROM Marital_Status
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_OCCUPATION =====
CREATE PROC SP_VW_LIST_OCCUPATION
AS
BEGIN
SELECT OCCUPATION_ID, Description FROM Occupation
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_OPD_ID =====

CREATE PROC SP_VW_LIST_OPD_ID
AS
SELECT OPD_IPD_ID, Description = Code + ' - ' +  Description FROM OPD_IPD
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_OPD_ID_2 =====
CREATE PROC [dbo].[SP_VW_LIST_OPD_ID_2]
AS
SELECT OPD_IPD_ID, Description = Code + ' - ' +  Description FROM OPD_IPD
UNION ALL
SELECT OPD_IPD_ID = 0, Description = '< All >'


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_PACKAGES =====
CREATE PROC SP_VW_LIST_PACKAGES
AS
BEGIN
SELECT Package_ID, Description FROM Packages
ORDER BY Package_ID
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_PAYMENT_JOURNALS =====

CREATE PROC SP_VW_LIST_PAYMENT_JOURNALS
AS
SELECT 
	 Journal_ID
	,Description
	,Show_Cheque_No
FROM Payment_Journal
WHERE Value = 1

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_PAYMENT_MODES =====
CREATE proc [dbo].[SP_VW_LIST_PAYMENT_MODES]
as
begin
	select
		 Payment_Mode_ID = p.Payment_Mode_ID
		,Payment_Mode = p.Desciption
	from Payment_Modes P, Billing_Modules M
	where P.Billing_Module_ID = M.Billing_Module_ID
	and p.Active = 1
	order by  p.sort_no asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_PAYMENT_REVERSAL_JOURNALS =====
CREATE PROC SP_VW_LIST_PAYMENT_REVERSAL_JOURNALS
AS
SELECT 
	 Journal_ID
	,Description
	,Show_Cheque_No
FROM Payment_Journal
WHERE Value = -1
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_PRODUCT_SUBCATEGORY =====
CREATE PROC SP_VW_LIST_PRODUCT_SUBCATEGORY
AS
SELECT SubCategory_ID, Name FROM Product_SubCategory
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_RANKS =====

CREATE PROC SP_VW_LIST_RANKS
AS
SELECT Rank_ID, Description FROM Ranks
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_RELATIONS =====
CREATE PROC SP_VW_LIST_RELATIONS

AS
BEGIN
	SELECT Relation_ID,Description FROM Relations
	ORDER BY Description
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_SUPPLIERS =====
CREATE PROC SP_VW_LIST_SUPPLIERS
AS
BEGIN
	SELECT 
		 Supplier_ID
		,Name 
	FROM Suppliers
	ORDER BY Name
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_TARIFF_CODES =====
CREATE PROC SP_VW_LIST_TARIFF_CODES
AS
SELECT Tariff_Code_ID, Description FROM Tariff_Codes
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_TITLES =====
CREATE PROC SP_VW_LIST_TITLES
AS
SELECT TITLE_ID, DESCRIPTION
FROM Titles
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_USER_ROLES =====
CREATE PROC SP_VW_LIST_USER_ROLES
AS
SELECT * FROM VW_Roles
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_VITALS =====
CREATE PROC SP_VW_LIST_VITALS
AS
BEGIN
SELECT Vital_ID,Name, Has_D, Symbol FROM Vital_Signs
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_WAREHOUSE_TYPES =====
CREATE PROC SP_VW_LIST_WAREHOUSE_TYPES
AS
SELECT Types_ID, Description FROM WareHouse_Types
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_LIST_WAREHOUSES =====
CREATE PROC SP_VW_LIST_WAREHOUSES
AS
SELECT 
	 WareHouse_ID
	,Name	Description 
FROM WareHouses
WHERE Branch_ID = DBO.My_Branch_ID()
AND WareHouse_ID ! = DBO.My_WareHouse_ID()
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_attendance_Ages =====
CREATE proc sp_vw_nhis_attendance_Ages
(
 @begin_date varchar(15)
,@end_date varchar(15)
,@accreditor_id int
,@opd_ipd_id tinyint
)
as
begin
	declare
		 @vbegin_date date = convert(date, @begin_date,103)
		,@vend_date date = convert(date, @end_date,103)

/*
	declare 
		@tbl table
		(
			 id int identity primary key
			,description varchar(50)
			,opd varchar(32)
			,ipd varchar(32)
			,total varchar(32)
		)
*/
	--insert into @tbl(description,opd,ipd,total)
	select
		 description = 'Under 1 year'
		,OPD = dbo.format_number(sum((case when age < 1 and opd_ipd_id = 1 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when age < 1 and opd_ipd_id = 2 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age < 1 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id
	
	
	union all
	
	select
		 description = '1 - 4 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 1 and 4 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 1 and 4 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 1 and 4 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = '5 - 9 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 5 and 9 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 5 and 9 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 5 and 9 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = '10 - 14 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 10 and 14 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 10 and 14 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 10 and 14 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = '15 - 17 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 15 and 17 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 15 and 17 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 15 and 17 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = '18 - 19 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 18 and 19 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 18 and 19 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 18 and 19 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = '20 - 34 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 20 and 34 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 20 and 34 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 20 and 34 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = '35 - 49 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 35 and 49 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 35 and 49 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 35 and 49 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = '50 - 59 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 50 and 59 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 50 and 59 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 50 and 59 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = '60 - 69 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 60 and 69 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 60 and 69 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 60 and 69 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = '70 years and above'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age > 69 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age > 69 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age > 69 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = 'Totals'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum(1),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	
end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_attendance_Ages_old =====
create proc sp_vw_nhis_attendance_Ages_old
(
 @begin_date varchar(15)
,@end_date varchar(15)
,@accreditor_id int
,@opd_ipd_id tinyint
)
as
begin
	declare
		 @vbegin_date date = convert(date, @begin_date,103)
		,@vend_date date = convert(date, @end_date,103)

	declare 
		@tbl table
		(
			 id int identity primary key
			,description varchar(50)
			,opd varchar(32)
			,ipd varchar(32)
			,total varchar(32)
		)

	insert into @tbl(description,opd,ipd,total)
	select
		 description = 'Under 1 year'
		,OPD = dbo.format_number(sum((case when age < 1 and opd_ipd_id = 1 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when age < 1 and opd_ipd_id = 2 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age < 1 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id
	
	
	insert into @tbl(description,opd,ipd,total)
	select
		 description = '1 - 4 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 1 and 4 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 1 and 4 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 1 and 4 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id


	insert into @tbl(description,opd,ipd,total)
	select
		 description = '5 - 9 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 5 and 9 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 5 and 9 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 5 and 9 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id


	insert into @tbl(description,opd,ipd,total)
	select
		 description = '10 - 14 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 10 and 14 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 10 and 14 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 10 and 14 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id


	insert into @tbl(description,opd,ipd,total)
	select
		 description = '15 - 17 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 15 and 17 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 15 and 17 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 15 and 17 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id


	insert into @tbl(description,opd,ipd,total)
	select
		 description = '18 - 19 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 18 and 19 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 18 and 19 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 18 and 19 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id


	insert into @tbl(description,opd,ipd,total)
	select
		 description = '20 - 34 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 20 and 34 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 20 and 34 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 20 and 34 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id


	insert into @tbl(description,opd,ipd,total)
	select
		 description = '35 - 49 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 35 and 49 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 35 and 49 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 35 and 49 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id


	insert into @tbl(description,opd,ipd,total)
	select
		 description = '50 - 59 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 50 and 59 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 50 and 59 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 50 and 59 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id


	insert into @tbl(description,opd,ipd,total)
	select
		 description = '60 - 69 years'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age between 60 and 69 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age between 60 and 69 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age between 60 and 69 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id


	insert into @tbl(description,opd,ipd,total)
	select
		 description = '70 years and above'
		,OPD = dbo.format_number(sum((case when opd_ipd_id = 1 and age > 69 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case when opd_ipd_id = 2 and age > 69 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum((case when age > 69 then 1 else 0 end)),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id


	select * from @tbl
	order by id asc
	
end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_claim_supp_drugs_by_form =====

create proc sp_vw_nhis_claim_supp_drugs_by_form
(@form_id bigint)
as
begin
	select 
		* 
	from nhis_claim_drugs
	where form_id = @form_id
	and id not in
	(
	select top 5 
		id 
	from nhis_claim_drugs 
	where form_id = @form_id
	order by id asc
	)
end
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_claims_details =====
CREATE proc [dbo].[sp_vw_nhis_claims_details]
(
 @begin_date varchar(15)
,@end_date varchar(15)
,@accreditor_id int
,@opd_ipd_id tinyint
)
as

declare
	 @vbegin_date date = convert(date, @begin_date,103)
	,@vend_date date = convert(date, @end_date,103)


select      
*
,claimsofficer = (select Claim_Officer_Name from Facility_Branches where Branch_ID = dbo.My_Branch_ID())
,claimsofficersign = (select Claim_Officer_Sign from Facility_Branches where Branch_ID = dbo.My_Branch_ID())
FROM  nhis_claims
where firstvisit between @vbegin_date and @vend_date
and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_claims_details_by_claim_id =====

CREATE proc sp_vw_nhis_claims_details_by_claim_id
(
	@claimid varchar(50)
)
as

	select      
		*
		,claimsofficer = (select Claim_Officer_Name from Facility_Branches where Branch_ID = dbo.My_Branch_ID())
		,claimsofficersign = (select Claim_Officer_Sign from Facility_Branches where Branch_ID = dbo.My_Branch_ID())
	FROM  nhis_claims
	where claimid = @claimid


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_claims_details_supplementary =====

CREATE proc [dbo].[sp_vw_nhis_claims_details_supplementary]
(
	 @begin_date varchar(15)
	,@end_date varchar(15)
	,@accreditor_id int
	,@opd_ipd_id tinyint
)
as
begin
	declare
		 @vbegin_date date = convert(date, @begin_date,103)
		,@vend_date date = convert(date, @end_date,103)


	select      
	*
	,claimsofficer = (select Claim_Officer_Name from Facility_Branches where Branch_ID = dbo.My_Branch_ID())
	,claimsofficersign = (select Claim_Officer_Sign from Facility_Branches where Branch_ID = dbo.My_Branch_ID())
	FROM  nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id
	and form_id in
	(
		select 
			d.form_id 
		from nhis_claim_drugs d, nhis_claims c
		where d.form_id = c.form_id
		and c.firstvisit between @vbegin_date and @vend_date
		and (case @accreditor_id when 0 then 0 else c.accreditor_id end) = @accreditor_id
		and (case @opd_ipd_id when 0 then 0 else c.opd_ipd_id end) = @opd_ipd_id
		group by d.form_id
		having count(1) > 5
	)
end
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_claims_drugs =====

CREATE proc sp_vw_nhis_claims_drugs
(
 @begin_date varchar(15)
,@end_date varchar(15)
,@accreditor_id int
,@opd_ipd_id tinyint
)
as

declare
	 @vbegin_date date = convert(date, @begin_date,103)
	,@vend_date date = convert(date, @end_date,103)


select      
	 code = d.code
	,description = d.description
	,opd_qty = dbo.format_number(sum((case c.opd_ipd_id when 1 then d.quantity else 0 end)),0,'','F')
	,opd_amt = dbo.format_number(sum((case c.opd_ipd_id when 1 then d.totalcost else 0 end)),2,'','F')
	,ipd_qty = dbo.format_number(sum((case c.opd_ipd_id when 2 then d.quantity else 0 end)),0,'','F')
	,ipd_amt = dbo.format_number(sum((case c.opd_ipd_id when 2 then d.totalcost else 0 end)),2,'','F')
	,total_qty = dbo.format_number(sum(d.quantity),0,'','F')
	,total_amt = dbo.format_number(sum(d.totalcost),2,'','F')
FROM  nhis_claims c, nhis_claim_drugs d
where c.form_id = d.form_id
and c.firstvisit between @vbegin_date and @vend_date
and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id
group by d.code,d.description

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_claims_list =====

CREATE proc [dbo].[sp_vw_nhis_claims_list]
(
 @begin_date varchar(15)
,@end_date varchar(15)
,@accreditor_id int
,@opd_ipd_id tinyint
)
as

declare
	 @vbegin_date date = convert(date, @begin_date,103)
	,@vend_date date = convert(date, @end_date,103)


select      
	 claimid
	,folder = foldernum
	,insnum
	,fullname = OtherNames + ' ' + Surname
	,gender = LEFT(Sex, 1)
	,age
	,opd = convert(bit,(case opd when '-1' then 1 else 0 end))
	,ipd = convert(bit,(case ipd when '-1' then 1 else 0 end))
	,lab  = convert(bit,(case diagnostic when '-1' then 1 else 0 end))
	,drg =  convert(bit,(case pharmacy when '-1' then 1 else 0 end))
	,ICD = dbo.nhis_GetCdiag(form_id, 1)
	,Diagnosis = dbo.nhis_GetCdiag(form_id, 2)
	,firstvisit
	,days = duration
	,gdrg = tgdrg
	,topd
	,tipd
	,tlab = tinv
	,tdrg = tpharm
	,total = ttotal
FROM  nhis_claims
where firstvisit between @vbegin_date and @vend_date
and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_diagnosis_list =====
CREATE proc sp_vw_nhis_diagnosis_list
as
select 
	 code  = d.Code
	,description = d.Name
	,gdrg = s.Code + ' - ' + s.Description
from Diagnosis_List d, Service_List s
where d.Service_ID = s.Service_ID
and Diagnosis_ID > 1
order by d.Code
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_investigation_list =====

create proc sp_vw_nhis_investigation_list
(@form_id bigint)
as
begin
	declare 
	 @tariff_code_id smallint = 2
	,@tariff_date date = getdate()
	
	select 
		 @tariff_code_id = a.Tariff_Code_ID
		,@tariff_date = a.Start_Dt
	from nhis_claims c,Attendance a
	where c.attendance_id = a.Attendance_ID
	and c.form_id = @form_id
	
	select
		 @tariff_code_id = ISNULL(@tariff_code_id, 2)
		,@tariff_date = ISNULL(@tariff_date, GETDATE())
		
	select 
		 gdrg = l.Code 
		,description = l.Description
		,amt = dbo.format_number(dbo.Date_Service_Cost(l.Service_ID, @tariff_code_id, @tariff_date),2,'','F')
		,category_id = l.Category_ID
		,[type_id] =  t.Types_ID
	from Service_List l, Service_Category c, Service_Types t
	where l.Category_ID = c.Category_ID
	and c.Types_ID = t.Types_ID
	and t.Types_ID = 3
	and c.Category_ID in (4)

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_service_list =====

CREATE proc sp_vw_nhis_service_list
(@form_id bigint)
as
begin
	declare 
	 @tariff_code_id smallint = 2
	,@tariff_date date = getdate()
	
	select 
		 @tariff_code_id = a.Tariff_Code_ID
		,@tariff_date = a.Start_Dt
	from nhis_claims c,Attendance a
	where c.attendance_id = a.Attendance_ID
	and c.form_id = @form_id
	
	select
		 @tariff_code_id = ISNULL(@tariff_code_id, 2)
		,@tariff_date = ISNULL(@tariff_date, GETDATE())
		
	select 
		 gdrg = l.Code 
		,description = l.Description
		,amt = dbo.format_number(dbo.Date_Service_Cost(l.Service_ID, @tariff_code_id, @tariff_date),2,'','F')
		,category_id = l.Category_ID
		,[type_id] =  t.Types_ID
	from Service_List l, Service_Category c, Service_Types t
	where l.Category_ID = c.Category_ID
	and c.Types_ID = t.Types_ID
	and t.Types_ID = 3
	and c.Category_ID not in (4)

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_nhis_totals =====
CREATE proc sp_vw_nhis_totals
(
 @begin_date varchar(15)
,@end_date varchar(15)
,@accreditor_id int
,@opd_ipd_id tinyint
)
as
begin

	declare
		 @vbegin_date date = convert(date, @begin_date,103)
		,@vend_date date = convert(date, @end_date,103)


	select
		 description = 'No.# of Attendance'
		,OPD = dbo.format_number(sum((case opd_ipd_id when 1 then 1 else 0 end)),0,'','F')
		,IPD = dbo.format_number(sum((case opd_ipd_id when 2 then 1 else 0 end)),0,'','F')
		,Total = dbo.format_number(sum(1),0,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	select
		 description = 'Cost of Service in (GHS)'
		,OPD = dbo.format_number(sum((case opd_ipd_id when 1 then topd else 0 end)),2,'','F')
		,IPD = dbo.format_number(sum((case opd_ipd_id when 2 then tipd else 0 end)),2,'','F')
		,Total = dbo.format_number(sum(ttotal),2,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = 'Cost of Drugs in (GHS)'
		,OPD = dbo.format_number(sum((case opd_ipd_id when 1 then tpharm else 0 end)),2,'','F')
		,IPD = dbo.format_number(sum((case opd_ipd_id when 2 then tpharm else 0 end)),2,'','F')
		,Total = dbo.format_number(sum(tpharm),2,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = 'Cost of Investigations in (GHS)'
		,OPD = dbo.format_number(sum((case opd_ipd_id when 1 then tinv else 0 end)),2,'','F')
		,IPD = dbo.format_number(sum((case opd_ipd_id when 2 then tinv else 0 end)),2,'','F')
		,Total = dbo.format_number(sum(tinv),2,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

	union all
	
	select
		 description = 'Total Cost of Treatment in (GHS)'
		,OPD = dbo.format_number(sum((case opd_ipd_id when 1 then ttotal else 0 end)),2,'','F')
		,IPD = dbo.format_number(sum((case opd_ipd_id when 2 then ttotal else 0 end)),2,'','F')
		,Total = dbo.format_number(sum(ttotal),2,'','F')
	from nhis_claims
	where firstvisit between @vbegin_date and @vend_date
	and (case @accreditor_id when 0 then 0 else accreditor_id end) = @accreditor_id
	and (case @opd_ipd_id when 0 then 0 else opd_ipd_id end) = @opd_ipd_id

end
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_PATIENT_CARDS =====
CREATE proc  SP_VW_PATIENT_CARDS
(@PATIENT_ID bigint)
AS
begin
	select 
		 Card_ID = C.Card_ID 
		,Patient_ID = C.Patient_ID
		,Card_No = C.Card_No
		,Status = S.Description
		,Pay_Mode = p.Desciption
		,Issue_Dt = dbo.format$(C.Start_Dt,'dd/MMM/yyyy')
		,Expiry_Dt = dbo.format$(C.End_Dt,'dd/MMM/yyyy')
		,Days_Left =  dbo.get_age(getdate(), end_dt)
		,Issue_Branch = B.Name
		,Create_by = C.Create_by
		,Create_Dt = dbo.format$(C.Create_Dt,'dd/MM/yy H:mm TT')
		,btnAddAtt = convert(sysname,'Add Attendance')
		,btnEditCd = convert(sysname, 'Modify Card')
		,SerialNo = c.card_serial_no
		,Color	= l.Description
	from Patient_Cards C
	,Card_Status S
	,Payment_Modes P
	,Billing_Modules M
	,Facility_Branches B
	,ColorTable l
	where C.Status_ID = S.Status_ID
	and C.Payment_Mode_ID = P.Payment_Mode_ID
	and C.Origin_Branch_ID = B.Branch_ID
	and P.Billing_Module_ID = M.Billing_Module_ID
	and dbo.FnGetCardColorID(c.Card_ID) = l.ColorID
	and c.patient_id = @patient_id
	order by c.Payment_Mode_ID desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_PATIENT_FINGERS =====
CREATE PROC SP_VW_PATIENT_FINGERS
(@PATIENT_ID BIGINT)
AS
BEGIN

	SELECT
		 ID		= P.ID
		,Reg_Finger = F.Description 
	FROM Patient_Fingers P, Fingers F
	WHERE P.Finger_ID = F.Finger_ID
	AND P.Patient_ID = @PATIENT_ID

END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_PATIENT_OTHER_INFO =====

CREATE PROC SP_VW_PATIENT_OTHER_INFO (@PATIENT_ID BIGINT)
AS
BEGIN
	SELECT
		 Patient_ID		= P.Patient_ID
		,Education_Level = E.Description
		,Occupation = O.Description
		,Marital_Status = M.Description
		,Blood_Group = B.Description 
		,Office_Phone = P.Office_Phone
		,Office_Extension = P.Office_Extension
		,Fax_No = P.Fax_No
		,Home_Phone = P.Home_Phone
		,Email = P.Email
		,Address = P.Address
		,Street = P.Street
		,Province = P.Province
		,State = P.State
		,Next_Of_Kin = P.Next_Of_Kin
		,Next_Of_Kin_Phone = P.Next_Of_Kin_Phone
		,Create_by = P.Create_by
		,Create_Dt = dbo.Format_Date(Create_Dt,'DDD DD MMMM, YYYY  h:mm TT')
	FROM Patient_Other_Info P, Education_Level E, Occupation O, Marital_Status M, Blood_Groups B
	WHERE P.Education_Level_ID = E.Education_Level_ID
	AND P.Occupation_ID = O.Occupation_ID
	AND P.Marital_Status_ID = M.Marital_Status_ID
	AND P.Blood_Group_ID = B.Blood_Group_ID
	AND P.Patient_ID = @PATIENT_ID

END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_PATIENT_PMT_HISTORY =====

CREATE PROC [dbo].[SP_VW_PATIENT_PMT_HISTORY]
(@PATIENT_ID BIGINT, @BEGIN_DT DATE, @END_DT DATE)
AS
BEGIN

	declare 
	  @hist_id	int	= 0
	 ,@bal		decimal(20,2) = 0
	 ,@max_id	int = 0


	--,@BEGIN_BAL DECIMAL(20,2) = DBO.Get_Patient_Bal(@PATIENT_ID, @BEGIN_DT, @END_DT,'OPEN_BAL')
	--,@CLOSE_BAL DECIMAL(20,2) = DBO.Get_Patient_Bal(@PATIENT_ID, @BEGIN_DT, @END_DT,'CLOSE_BAL')

	declare	 @hist table(hist_id		int identity(1,1) primary key
						,receipt_no		bigint null
						,date_dt		date null
						,time_tm		time null
						,description	varchar(300) not null
						,debit			decimal(20,2) default(0) not null
						,credit			decimal(20,2) default(0) not null
						,balance		decimal(20,2) default(0) not null
						,level_id		smallint default(1) not null
						,create_by		sysname null
						,create_dt		datetime null
						,dr_cr			char(2) null
						,amt			decimal(20,2) default(0) not null
					)


	declare	 @histv table(hist_id		int identity(1,1) primary key
						,receipt_no		bigint null
						,date_dt		date null
						,time_tm		time null
						,description	varchar(300) not null
						,debit			decimal(20,2) default(0) not null
						,credit			decimal(20,2) default(0) not null
						,balance		decimal(20,2) default(0) not null
						,level_id		smallint default(1) not null
						,create_by		sysname null
						,create_dt		datetime null
						,dr_cr			char(2) null
						,amt			decimal(20,2) default(0) not null
					)

	declare	 @histf table(hist_id		int identity(1,1) primary key
						,receipt_no		bigint null
						,date_dt		date null
						,time_tm		time null
						,description	varchar(300) not null
						,debit			decimal(20,2) default(0) not null
						,credit			decimal(20,2) default(0) not null
						,balance		decimal(20,2) default(0) not null
						,level_id		smallint default(1) not null
						,create_by		sysname null
						,create_dt		datetime null
						,dr_cr			char(2) null
						,amt			decimal(20,2) default(0) not null
					)
					
	/* Insert all Attendances */
	insert into @HIST(description,DEBIT,CREDIT,date_dt,time_tm,CREATE_BY,RECEIPT_NO,level_id,dr_cr,amt) 
	select
		  description	= 'Total Bill On Claim #: ' + CONVERT(varchar(50),a.attendance_id)+ ' Charged'
		 ,debit			= dbo.fn_patient_bill(a.attendance_id)
		 ,credit		= 0
		 ,date_dt		= a.Start_Dt
		 ,time_tm		= a.Start_Tm
		 ,Create_by		= a.Create_by
		 ,receipt_no	= null
		 ,level_id		= 3
		 ,dr_cr			= (case when dbo.fn_patient_bill(a.attendance_id) = 0 then '' else  'DR' end)
		 ,amt			=  -1 * dbo.fn_patient_bill(a.attendance_id)
	from Attendance a
	where Patient_ID = @PATIENT_ID
	
	/* Insert all payments made */
	insert into @HIST(description,DEBIT,CREDIT,date_dt,time_tm,CREATE_BY,RECEIPT_NO,level_id,dr_cr,amt) 
	select
		  description	= j.Description + (case h.add_description when 1 then  isnull('/' + h.Description,'') else '' end)
		 ,debit			= (case when j.Value < 0 then h.Amt else 0 end)
		 ,credit		= (case when j.Value > 0 then h.Amt else 0 end)
		 ,date_dt		= h.Payment_Dt
		 ,time_tm		= h.Payment_Tm
		 ,Create_by		= h.Create_by
		 ,receipt_no	= (CASE h.Receipt_ID WHEN 0 THEN NULL ELSE Receipt_ID END)
		 ,level_id		= 2
		 ,dr_cr			= (case when j.Value = 0 then '' when j.Value < 0 then 'DR' else 'CR' end)
		 ,amt			= j.value * h.Amt
	from 
	 Patient_Pmt_History H
	,Payment_Journal J
	where H.Journal_ID = J.Journal_ID
	and h.Patient_ID = @PATIENT_ID
	--and h.Payment_Dt between @BEGIN_DT and @END_DT


	insert into @histv(description,debit,credit,date_dt,time_tm,create_by,receipt_no,level_id,dr_cr,amt)
	select 
		 description
		,debit
		,credit
		,date_dt
		,time_tm
		,create_by
		,receipt_no
		,level_id
		,dr_cr
		,amt 
	from @hist
	order by date_dt, time_tm

	
	select 
		 @max_id = MAX(hist_id)
		,@hist_id = min(hist_id)
	from @histv
	
	while @hist_id <= @max_id
	begin
		select 
			@bal = SUM(credit) - sum(debit)
		from @histv
		where hist_id <= @hist_id
		
		--set @Rbal = @Rbal + @bal
		
		update @histv set 
			balance = @bal
		where hist_id = @hist_id
		
		set @hist_id = @hist_id + 1
	end

	/* get Opening Balance Here */
	 select 
		 @hist_id = 0
		,@bal = 0
	 
	select 
		@hist_id = MAX(hist_id)
	from @histv
	where date_dt < @BEGIN_DT
	
	select 
		@bal = balance
	from @histv
	where hist_id = @hist_id
	
	print @hist_id

	select @bal = ISNULL(@bal,0)
	
	insert into @histf(description,debit,credit,date_dt,time_tm,create_by,receipt_no,level_id,dr_cr,amt,balance)
	select 
		 description = 'Balance as at Beginning of ' + dbo.format$(@BEGIN_DT,'ddd dd/MMM/yyyy')
		,debit		 = 0
		,credit		 = 0
		,date_dt	 = @BEGIN_DT
		,time_tm	 = CONVERT(time, '00:00:00')
		,create_by	 = ''
		,receipt_no	 =  null
		,level_id	 = 4
		,dr_cr		 = ''
		,amt		 = 0
		,balance	 = @bal



	insert into @histf(description,debit,credit,date_dt,time_tm,create_by,receipt_no,level_id,dr_cr,amt, balance)
	select 
		 description
		,debit
		,credit
		,date_dt
		,time_tm
		,create_by
		,receipt_no
		,level_id
		,dr_cr
		,amt
		,balance
	from @histv
	where date_dt between @BEGIN_DT and @END_DT
	order by date_dt, time_tm

	select 
		 Hist_ID = HIST_ID
		,Receipt_ID = RECEIPT_NO
		,Date =  DBO.Format_DateTime(DATE_DT, 'dd-MMM-yyyy')
		,Time = DBO.Format_DateTime(TIME_TM,'hh:mm tt')
		,Description = DESCRIPTION
		,Debit = (CASE DEBIT WHEN 0 THEN '' ELSE dbo.Format_Money(DEBIT,0) END)
		,Credit =(CASE CREDIT WHEN 0 THEN '' ELSE DBO.Format_Money(CREDIT,0) END)
		,Balance = dbo.format#(BALANCE,'#.##')
		,Operator = h.CREATE_BY
		,dr_cr = h.dr_cr
		,amt = (CASE h.amt WHEN 0 THEN '0.00' ELSE dbo.format#(h.amt,'#.##') END)
	FROM @HISTf h
	order by h.hist_id
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_PATIENT_RELATIVES_BY_PATIENT_ID =====

CREATE PROC SP_VW_PATIENT_RELATIVES_BY_PATIENT_ID
(@PATIENT_ID BIGINT)
AS
BEGIN
	SELECT * FROM VW_Patient_Relatives
	WHERE Patient_ID = @PATIENT_ID
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_PAYMENT_JOURNAL_BY_JOURNAL_ID =====
CREATE PROC SP_VW_PAYMENT_JOURNAL_BY_JOURNAL_ID
(@JOURNAL_ID INT)
AS
SELECT 
	 Journal_ID
	,Description
	,Show_Cheque_No
FROM Payment_Journal
WHERE Journal_ID = @JOURNAL_ID
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_RECEIPT =====
CREATE proc SP_VW_RECEIPT
(@RECEIPT_ID bigint)
as
begin
	select
		 Branch_Name	= B.Name
		,Address		= B.Address
		,Phone_1		= b.Phone_1
		,Receipt_ID		= A.Receipt_ID
		,cDate			= dbo.format_datetime(A.Payment_Dt,'dd MMM,yyyy')
		,cTime			= dbo.format_datetime(A.Time, 'hh:mm tt')
		,Folder_No		= P.Folder_No
		,Name			= P.Full_Name
		,Gender			= P.Gender
		,Age			= P.Age
		,Amt			= ABS(A.AMT)
		,Amt_In_Words	= DBO.Amount_To_Words(ABS(A.AMT))
		,Description	= A.Description
		,Breakdown		= dbo.fn_receipt_breakdown(@receipt_id)
		,Operator		= A.Create_By + ' @ ' + dbo.format_datetime(A.Create_Dt,'dd-MMM-yyyy hh:mm tt')
	from dbo.VW_Patient_Amt A, VW_Patient_1 P, Facility_Branches B
	where A.Patient_ID = P.Patient_ID
	and A.Branch_ID = B.Branch_ID
	and A.Obj_ID = 1
	and A.Receipt_ID = @RECEIPT_ID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_request_date_option =====
CREATE proc sp_vw_request_date_option
as
begin
	select id = 'any', description =  '<Any date>'
	union all
	select id = 'request_date', description = 'Request date'
	union all
	select id = 'supply_date', description = 'Supply date'
	union all
	select id = 'approve_date', description = 'Approve date'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_request_details =====
CREATE proc [dbo].[sp_vw_request_details]
(@request_id int, @search varchar(100) = '')
as
begin
	declare @source_warehouse_id int, @dest_warehouse_id int

	select 
		 id = d.id
		,code  = t.Code
		,description = t.Name
		,size = k.Description
		,request_qty = dbo.format_qty(d.request_qty)
		,supply_qty = dbo.format_qty(d.supply_qty)
		,remain_qty =  dbo.format_qty(d.request_qty - d.supply_qty)
		,sender_stock = dbo.format_qty(dbo.fn_inventory_product_get_qty_left(d.product_package_id, r.request_warehouse_id))
		,supplier_stock = dbo.format_qty(dbo.fn_inventory_product_get_qty_left(d.product_package_id, r.supply_warehouse_id))
	from request_details d, Product_Packages p, Product_Types t, Packages k, requests r
	where d.request_id = r.request_id
	and d.product_package_id = p.Product_Package_ID
	and p.Product_Type_ID = t.Product_Type_ID
	and p.Package_ID = k.Package_ID
	and d.request_id = @request_id
	and ((t.Name like '%' + @search + '%') or (t.Code like '%' + @search + '%'))
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_request_items_available =====

CREATE proc sp_vw_request_items_available
(@request_id int, @search varchar(200) = '')
as
select top 50
	 product_package_id = p.Product_Package_ID
	,Code = t.Code
	,Description = t.Name 
	,size = g.Description
	,brand =  b.Name
	,Manufacturer = m.Name
from Product_Packages p, Product_Types t, Packages g, Product_Brands b, Manufacturers m
where p.Product_Type_ID = t.Product_Type_ID
and p.Package_ID = g.Package_ID
and t.Brand_ID = b.Brand_ID
and t.Manufacturer_ID = m.Manufacturer_ID
and  p.Product_Package_ID not in 
(
select product_package_id 
from request_details 
where request_id = @request_id
)
and (
	(t.Name like '%' + @search + '%')
	or (t.Code like '%' + @search + '%')
	)
order by t.Name asc, g.Description asc


--select * from request_details
GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_request_status =====
CREATE proc sp_vw_request_status
(@begin_date date, @end_date date, @date_option varchar(20))
as
begin

	select 
		 @begin_date = (case @date_option when 'any' then convert(date,'1900-01-01') else @begin_date end)
		,@end_date = (case @date_option when 'any' then convert(date,'1900-01-01') else @end_date end)

	select 
		 status_id = 0
		,description = '<All status>'
		,long_description = (select 
								'<All status> (' + dbo.format_number(COUNT(1),0,'','F') + ')'
							 from requests r
							 where (case @date_option when 'any' then convert(date,'1900-01-01')
									when 'request_date' then r.request_date
									when 'supply_date' then r.supply_date
									when 'approve_date' then r.approve_date
									end
								  )  between @begin_date and @end_date
							and (
									 (r.request_warehouse_id = dbo.My_WareHouse_ID())
								  or (r.supply_warehouse_id = dbo.My_WareHouse_ID())
								 )
							)
				union all
	select 
		 status_id
		,description 
		,long_description = (select 
								s.description + ' (' + dbo.format_number(COUNT(1),0,'','F') + ')'
							 from requests r
							 where r.status_id = s.status_id
							 and (case @date_option when 'any' then convert(date,'1900-01-01')
									when 'request_date' then request_date
									when 'supply_date' then supply_date
									when 'approve_date' then approve_date
									end
								  )  between @begin_date and @end_date
							and (
									 (r.request_warehouse_id = dbo.My_WareHouse_ID())
								  or (r.supply_warehouse_id = dbo.My_WareHouse_ID())
								 )
							)
	from request_status s
	order by status_id asc
end


GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_requests =====

CREATE proc [dbo].[sp_vw_requests]
(@begin_date date, @end_date date, @date_option varchar(20)
,@status_id tinyint = 0, @request_id varchar(50) = '', @search_by varchar(50)
)
as
begin

	select 
		 @begin_date = (case @date_option when 'any' then convert(date,'1900-01-01') else @begin_date end)
		,@end_date = (case @date_option when 'any' then convert(date,'1900-01-01') else @end_date end)

	if (@search_by = 'other')
	begin
		select 
			 request_id
			,status =  s.description
			,request_date = dbo.Format_DateTime(r.request_date, 'dd/MMM/yy') + ' ' + dbo.Format_DateTime(r.request_time, 'hh:mm tt')
			,request_from = w.Name
			,request_to = ws.Name
			,request_by = r.request_user
			,request_items = isnull((select sum(d.request_qty) from request_details d where d.request_id = r.request_id),0)
			,supply_items = isnull((select sum(d.supply_qty) from request_details d where d.request_id = r.request_id),0)
			,remain_items = isnull((select sum(d.request_qty) - sum(d.supply_qty) from request_details d where d.request_id = r.request_id),0)
			,supply_date = dbo.Format_DateTime(r.supply_date, 'dd/MMM/yy')  + ' ' +  dbo.Format_DateTime(r.supply_time, 'hh:mm tt')
			,supply_by = r.supply_user
			,approve_date  = dbo.Format_DateTime(r.approve_date, 'dd/MMM/yy') + ' ' + dbo.Format_DateTime(r.approve_time, 'hh:mm tt')
			,approve_by = r.approve_user
		from requests r, WareHouses w, request_status s, WareHouses ws
		where r.request_warehouse_id = w.WareHouse_ID
		and r.supply_warehouse_id = ws.WareHouse_ID
		and r.status_id = s.status_id
		and (case @status_id when 0 then 0 else r.status_id end) = @status_id
		and (case @date_option when 'any' then convert(date,'1900-01-01')
				when 'request_date' then request_date
				when 'supply_date' then supply_date
				when 'approve_date' then approve_date
				end
			)  between @begin_date and @end_date
		and ((r.request_warehouse_id = dbo.My_WareHouse_ID())
			 or (r.supply_warehouse_id = dbo.My_WareHouse_ID())
			 )
		order by request_id desc
	end

	if (@search_by = 'request_id')
	begin
		select top 100
			 request_id
			,status =  s.description
			,request_date = dbo.Format_DateTime(r.request_date, 'dd/MMM/yy') + ' ' + dbo.Format_DateTime(r.request_time, 'hh:mm tt')
			,request_from = w.Name
			,request_to = ws.Name
			,request_by = r.request_user
			,request_items = isnull((select sum(d.request_qty) from request_details d where d.request_id = r.request_id),0)
			,supply_items = isnull((select sum(d.supply_qty) from request_details d where d.request_id = r.request_id),0)
			,remain_items = isnull((select sum(d.request_qty) - sum(d.supply_qty) from request_details d where d.request_id = r.request_id),0)
			,supply_date = dbo.Format_DateTime(r.supply_date, 'dd/MMM/yy')  + ' ' +  dbo.Format_DateTime(r.supply_time, 'hh:mm tt')
			,supply_by = r.supply_user
			,approve_date  = dbo.Format_DateTime(r.approve_date, 'dd/MMM/yy') + ' ' + dbo.Format_DateTime(r.approve_time, 'hh:mm tt')
			,approve_by = r.approve_user
		from requests r, WareHouses w, request_status s, WareHouses ws
		where r.request_warehouse_id = w.WareHouse_ID
		and r.supply_warehouse_id = ws.WareHouse_ID
		and r.status_id = s.status_id
		and ((r.request_warehouse_id = dbo.My_WareHouse_ID())
			 or (r.supply_warehouse_id = dbo.My_WareHouse_ID())
			 )
		and CONVERT(varchar(50), r.request_id) like '%' + @request_id + '%'
		order by request_id desc
		
	end
end



GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_vw_requests_by_request_id =====
create proc sp_vw_requests_by_request_id
(@request_id int)
as
select 
	 request_id
	,status =  s.description
	,request_date = dbo.Format_DateTime(r.request_date, 'dd/MMM/yy') 
	,request_time = dbo.Format_DateTime(r.request_time, 'hh:mm tt')
	,request_from = w.Name
	,request_to = ws.Name
	,request_by = r.request_user
	,request_items = isnull((select sum(d.request_qty) from request_details d where d.request_id = r.request_id),0)
	,supply_items = isnull((select sum(d.supply_qty) from request_details d where d.request_id = r.request_id),0)
	,remain_items = isnull((select sum(d.request_qty) - sum(d.supply_qty) from request_details d where d.request_id = r.request_id),0)
	,supply_date = dbo.Format_DateTime(r.supply_date, 'dd/MMM/yy')
	,supply_time =  dbo.Format_DateTime(r.supply_time, 'hh:mm tt')
	,supply_by = r.supply_user
	,approve_date  = dbo.Format_DateTime(r.approve_date, 'dd/MMM/yy')
	,approve_time =  dbo.Format_DateTime(r.approve_time, 'hh:mm tt')
	,approve_by = r.approve_user
from requests r, WareHouses w, request_status s, WareHouses ws
where r.request_warehouse_id = w.WareHouse_ID
and r.supply_warehouse_id = ws.WareHouse_ID
and r.status_id = s.status_id
and r.request_id = @request_id
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_ROLE_MEMBERS =====
CREATE PROC SP_VW_ROLE_MEMBERS
(@ROLE_NAME SYSNAME, @SEARCH VARCHAR(50) = '')
AS
BEGIN
	SELECT
		Name 
	FROM VW_Users
	WHERE IS_ROLEMEMBER(@ROLE_NAME,Name) = 1
	AND Name LIKE '%' + @SEARCH + '%'
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_SEARCH_PATIENT_BY_BASIC =====
CREATE PROC [dbo].[SP_VW_SEARCH_PATIENT_BY_BASIC]
(@SEARCH_BY VARCHAR(50), @SEARCH VARCHAR(50), @Args nvarchar(3000) = '')
AS
BEGIN

	set @SEARCH = REPLACE(@search,' ','%')

	IF (@SEARCH_BY = 'FOLDER_NO')
	BEGIN
		SELECT TOP 10 * FROM VW_Patient_1
		WHERE FOLDER_NO LIKE '%' + @SEARCH + '%'
		order by Patient_ID desc
	END
	
	IF (@SEARCH_BY = 'MOBILE_NO')
	BEGIN
		SELECT TOP 20 * FROM VW_Patient_1
		WHERE Mobile_No LIKE '%' + @SEARCH + '%'
		order by Patient_ID desc
	END
	
	IF (@SEARCH_BY = 'FULL_NAME')
	BEGIN
		SELECT TOP 10 
			* 
		FROM VWPatientSearch
		WHERE Patient_ID in
		(select top 10
			Patient_ID
		from Patients
		where Location like '%' + @Args + '%'
		and
			(
				(First_Name + isnull( ' ' + Middle_Name,'') + ' ' + Last_Name LIKE '%' + @SEARCH + '%')
				 or
				(Last_Name + isnull( ' ' + Middle_Name,'') + ' ' + First_Name LIKE '%' + @SEARCH + '%')
				 or
				(Last_Name + ' ' + First_Name LIKE '%' + @SEARCH + '%')
				 or
				(First_Name + ' ' + Last_Name LIKE '%' + @SEARCH + '%')
			)
		)
		order by Patient_ID desc
	END
	
	IF (@SEARCH_BY = 'CARD_NO')
	BEGIN
		SELECT TOP 50 * FROM VW_Patient_1
		WHERE Patient_ID IN (SELECT Patient_ID FROM Patient_Cards WHERE Card_No = @SEARCH )
		order by Patient_ID desc
	END
	
	IF (@SEARCH_BY = 'CLAIM_NO')
	BEGIN
		SELECT TOP 50 * FROM VW_Patient_1
		WHERE Patient_ID IN (SELECT Patient_ID FROM Attendance 
								WHERE CONVERT(VARCHAR(50),Attendance_ID) LIKE '%' + @SEARCH + '%'
								)
		order by Patient_ID desc
	END
	
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_SEARCH_PATIENT_BY_ID =====
CREATE PROC [dbo].[SP_VW_SEARCH_PATIENT_BY_ID] (@PATIENT_ID BIGINT)
AS
BEGIN
	SELECT * FROM VWPatientByID WHERE Patient_ID = @PATIENT_ID
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_SUPPLIERS =====
CREATE PROC SP_VW_SUPPLIERS
(@SEARCH VARCHAR(50))
AS
BEGIN
	SELECT
	  ID = S.Supplier_ID
	 ,Name = S.Name
	 ,Contact_Name = S.Contact_Person
	 ,Phone_1 = S.Phone_1
	 ,Phone_2 =  S.Phone_2
	 ,Address = S.Address
	 ,Street = S.Street
	 ,Province = S.Province
	 ,State = S.State
	 ,Country = C.Name
	FROM Suppliers S, Countrys C
	WHERE S.Country_ID = C.Country_ID
	AND S.Name LIKE '%' + @SEARCH + '%'
	ORDER BY Name
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_TRAN_LOG_DETAILS =====


CREATE PROC [dbo].[SP_VW_TRAN_LOG_DETAILS]
(@TRAN_LOG_ID BIGINT, @SEARCH VARCHAR(50))
AS
BEGIN
	SELECT
		 Detail_Log_ID = v.detail_log_id
		,Description = pt.Name
		,Qty = dbo.Format_Qty(ABS(v.Qty))
		,Unit_Price = DBO.Format_Money(ABS(Unit_Amt),0)
		,Amount = DBO.Format_Money(ABS(v.AMT),0)
		,Expiry = DBO.Format_DateTime(EXPIRY_DT, 'DD-MMM-yyyy')
		,Part_No = Part_No
		,Invoice_No = c.Invoice_No
		,Qty_Left = dbo.format_qty(dbo.tn_inventory_batch_get_qty_left(v.invoice_item_id,default))
	from inventory v, Invoice_Items i, Invoice c, product_packages pp, product_types pt, Packages p
	where v.invoice_item_id = i.invoice_item_id
	and i.invoice_id = c.invoice_id
	and v.product_package_id = pp.product_package_id
	and pp.product_type_id = pt.product_type_id 
	and pp.package_id  = p.package_id
	and  v.Tran_Log_ID = @tran_log_id
	and ((pt.name LIKE '%' + @SEARCH + '%')
		 OR (Part_No LIKE '%' + @SEARCH + '%')
		 OR (Invoice_No LIKE '%' + @SEARCH + '%')
		)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_TRAN_LOG_DETAILS_2 =====

CREATE PROC [dbo].[SP_VW_TRAN_LOG_DETAILS_2]
(@TRAN_LOG_ID BIGINT, @SEARCH VARCHAR(50) = '')
AS
BEGIN
	select
		 Detail_Log_ID = v.detail_log_id
		,Issue_Dt	= DBO.Format_DateTime(v.[date], 'DD-MMM-yyyy')
		,Part_No = ci.Part_No
		,Description = pt.Name
		,Issue_Size = p.Description
		,Qty = dbo.Format_Qty(ABS(v.qty))
		,Unit_Price = DBO.Format_Money(ABS(v.rate),0)
		,Amount = DBO.Format_Money(ABS(v.amt),0)
		,Invoice_No = Invoice_No
		,Expiry = DBO.Format_DateTime(EXPIRY_DT, 'DD-MMM-yyyy')
		,Qty_Left = DBO.FORMAT_QTY(dbo.fn_inventory_batch_get_qty_left(v.invoice_item_id, default))
	from inventory v, Invoice_Items ci, Invoice c, Product_Packages pp, Product_Types pt, Packages p
	where v.invoice_item_id = ci.Invoice_Item_ID
	and ci.Invoice_ID = c.Invoice_ID
	and v.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and pp.Package_ID = p.Package_ID
	and v.Tran_Log_ID = @TRAN_LOG_ID
	and ((pt.Name LIKE '%' + @SEARCH + '%')
		 or (ci.Part_No LIKE '%' + @SEARCH + '%')
		 or (c.Invoice_No LIKE '%' + @SEARCH + '%')
		)
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_TRAN_LOG_DETAILS_3 =====

create PROC [dbo].[SP_VW_TRAN_LOG_DETAILS_3]
(@TRAN_LOG_ID BIGINT, @SEARCH VARCHAR(50))
AS
BEGIN
	SELECT
		 Detail_Log_ID
		,Description = Product_Name
		,Qty = dbo.Format_Qty(ABS(Qty))
		,Unit_Price = DBO.Format_Money(ABS(Unit_Amt),0)
		,Amount = DBO.Format_Money(ABS(AMT),0)
		,Expiry = DBO.Format_DateTime(EXPIRY_DT, 'DD-MMM-yyyy')
		,Part_No = Part_No
		,Invoice_No = Invoice_No
		,Qty_Left = DBO.FORMAT_QTY(dbo.Invoice_Item_Qty_Left_2(DBO.MY_WAREHOUSE_ID(),INVOICE_ITEM_ID))
	FROM dbo.fn_inventory(dbo.My_WareHouse_ID())
	WHERE Tran_Log_ID = @TRAN_LOG_ID
	AND ((Product_Name LIKE '%' + @SEARCH + '%')
		 OR (Part_No LIKE '%' + @SEARCH + '%')
		 OR (Invoice_No LIKE '%' + @SEARCH + '%')
		)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_USER_ROLES =====
CREATE PROC SP_VW_USER_ROLES
(@USER_NAME SYSNAME, @SEARCH VARCHAR(50) = '')
AS
BEGIN
	SELECT 
		ID
		,Chk = CONVERT(BIT,IS_ROLEMEMBER(NAME,@USER_NAME))
		,Name
	FROM VW_Roles
	WHERE Name LIKE '%' + @SEARCH + '%'
END
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_USERS =====
CREATE proc SP_VW_USERS
(
	 @SEARCH		varchar(50) = ''
	,@BRANCH_ID		int = 0
	,@WAREHOUSE_ID	int = 0
	,@FACILITY_ID	int = 0
	,@dept_id		int = 0
)
AS
begin

	select 
		 Name = u.Name
		,Branch = dbo.Format_TitleCase(b.Name)
		,Warehouse =  dbo.Format_TitleCase(w.Name) 
		,Facility =  dbo.Format_TitleCase(f.Name)
		,Department = dbo.Format_TitleCase(d.Name) 
		,UserRole  = dbo.Format_TitleCase(r.Description) 
		,Branch_ID = b.Branch_ID
		,WareHouse_ID = w.WareHouse_ID
		,Facility_ID = f.Facility_ID
		,dept_id = d.dept_id
		,RoleID = r.RoleID
	from VW_Users U, Facility_Branches b, WareHouses w, Facility f, qdepts d, UserRolesTable r
	where U.Branch_ID = b.Branch_ID
	and u.WareHouse_ID = w.WareHouse_ID
	and u.Facility_ID = f.Facility_ID
	and u.dept_id = d.dept_id
	and u.RoleID = r.RoleID
	AND (CASE @BRANCH_ID WHEN 0 THEN 0 ELSE U.Branch_ID END) = @BRANCH_ID
	AND (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE U.WareHouse_ID END) = @WAREHOUSE_ID
	AND (CASE @FACILITY_ID WHEN 0 THEN 0 ELSE U.Facility_ID END) = @FACILITY_ID
	AND (CASE @dept_id WHEN 0 THEN 0 ELSE U.dept_id END) = @dept_id
	AND u.Name LIKE '%' + @SEARCH + '%'

	--select 
	--	 Name
	--	,Branch = ISNULL((SELECT dbo.Format_TitleCase(Name) FROM Facility_Branches WHERE Branch_ID = U.Branch_ID),'Unspecified')
	--	,Warehouse = ISNULL((SELECT dbo.Format_TitleCase(Name) FROM WareHouses WHERE WareHouse_ID = U.WareHouse_ID),'Unspecified')
	--	,Facility = ISNULL((SELECT dbo.Format_TitleCase(Name) FROM Facility WHERE Facility_ID = U.Facility_ID),'Unspecified')
	--	,Department = ISNULL((SELECT dbo.Format_TitleCase(Name) FROM qdepts WHERE dept_id = U.dept_id),'Unspecified')
	--	,Branch_ID
	--	,WareHouse_ID
	--	,Facility_ID
	--	,dept_id
	--FROM VW_Users U
	--WHERE (CASE @BRANCH_ID WHEN 0 THEN 0 ELSE U.Branch_ID END) = @BRANCH_ID
	--AND (CASE @WAREHOUSE_ID WHEN 0 THEN 0 ELSE U.WareHouse_ID END) = @WAREHOUSE_ID
	--AND (CASE @FACILITY_ID WHEN 0 THEN 0 ELSE U.Facility_ID END) = @FACILITY_ID
	--AND (CASE @dept_id WHEN 0 THEN 0 ELSE U.dept_id END) = @dept_id
	--AND Name LIKE '%' + @SEARCH + '%'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_VITALS_BY_ATTENDANCE_ID =====
CREATE PROC SP_VW_VITALS_BY_ATTENDANCE_ID
(@ATTENDANCE_ID BIGINT)
AS
SELECT * FROM VW_Vitals_History
WHERE ATTENDANCE_ID = @ATTENDANCE_ID
ORDER BY Episode_ID DESC
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_VITALS_BY_PATIENT_ID =====
CREATE PROC SP_VW_VITALS_BY_PATIENT_ID
(@PATIENT_ID BIGINT)
AS
SELECT * FROM VW_Vitals_History
WHERE Patient_ID = @PATIENT_ID
ORDER BY Episode_ID DESC
GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_WAREHOUSE_INVENTORY_STOCK =====
CREATE proc SP_VW_WAREHOUSE_INVENTORY_STOCK
(@CRITERIA VARCHAR(50) = 'NONE',@SEARCH VARCHAR(50) = '', @Begin_Dt DATE, @END_DT DATE)
AS
BEGIN
	IF (@CRITERIA = 'NONE')
	BEGIN
		SELECT 
			 Invoice_Item_ID = i.invoice_item_id
			,Invoice_No 
			,Expiry_Dt = DBO.FORMAT_DATE(vi.Expiry_Dt,'DDD DD-MMM-yyyy')
			,Batch_No = vi.Part_No
			,Qty_Stock = dbo.FORMAT_QTY(I.qty)
			,UnitCost = DBO.FORMAT_MONEY(I.rate,0)
			,Amount = DBO.FORMAT_MONEY(I.amt,0)
			,Package = P.Description
			,Description = PT.Name
			,Code = PT.Code 
		FROM dbo.inventory_batch_display I, Product_Packages pp, Product_Types PT, Packages P, Invoice_Items vi, Invoice v
		WHERE i.product_package_id = pp.Product_Package_ID
		and i.invoice_item_id = vi.Invoice_Item_ID
		and vi.Invoice_ID = v.Invoice_ID
		and pp.Product_Type_ID = PT.Product_Type_ID
		AND pp.Package_ID = P.Package_ID
		AND I.WareHouse_ID = DBO.My_WareHouse_ID()
		and i.qty > 0
		AND ((PT.Code LIKE '%' + @SEARCH + '%') OR ( PT.Name LIKE '%' + @SEARCH + '%')) 
		ORDER BY PT.Product_Type_ID
	END
	
	IF (@CRITERIA = 'EXPIRED')
	BEGIN
		SELECT 
			 Invoice_Item_ID = i.invoice_item_id
			,Invoice_No 
			,Expiry_Dt = DBO.FORMAT_DATE(vi.Expiry_Dt,'DDD DD-MMM-yyyy')
			,Batch_No = vi.Part_No
			,Qty_Stock = dbo.FORMAT_QTY(I.qty)
			,UnitCost = DBO.FORMAT_MONEY(I.rate,0)
			,Amount = DBO.FORMAT_MONEY(I.amt,0)
			,Package = P.Description
			,Description = PT.Name
			,Code = PT.Code 
		FROM dbo.inventory_batch_display I, Product_Packages pp, Product_Types PT, Packages P, Invoice_Items vi, Invoice v
		WHERE i.product_package_id = pp.Product_Package_ID
		and i.invoice_item_id = vi.Invoice_Item_ID
		and vi.Invoice_ID = v.Invoice_ID
		and pp.Product_Type_ID = PT.Product_Type_ID
		AND pp.Package_ID = P.Package_ID
		AND I.WareHouse_ID = DBO.My_WareHouse_ID()
		and i.qty > 0
		AND vi.Expiry_Dt <= DBO.Today()
		AND ((PT.Code LIKE '%' + @SEARCH + '%') OR ( PT.Name LIKE '%' + @SEARCH + '%') ) 
		ORDER BY PT.Product_Type_ID
	END
	
	IF (@CRITERIA = 'EXPIRE_RANGE')
	BEGIN
		SELECT 
			 Invoice_Item_ID = i.invoice_item_id
			,Invoice_No 
			,Expiry_Dt = DBO.FORMAT_DATE(vi.Expiry_Dt,'DDD DD-MMM-yyyy')
			,Batch_No = vi.Part_No
			,Qty_Stock = dbo.FORMAT_QTY(I.qty)
			,UnitCost = DBO.FORMAT_MONEY(I.rate,0)
			,Amount = DBO.FORMAT_MONEY(I.amt,0)
			,Package = P.Description
			,Description = PT.Name
			,Code = PT.Code 
		FROM dbo.inventory_batch_display I, Product_Packages pp, Product_Types PT, Packages P, Invoice_Items vi, Invoice v
		WHERE i.product_package_id = pp.Product_Package_ID
		and i.invoice_item_id = vi.Invoice_Item_ID
		and vi.Invoice_ID = v.Invoice_ID
		and pp.Product_Type_ID = PT.Product_Type_ID
		AND pp.Package_ID = P.Package_ID
		AND I.WareHouse_ID = DBO.My_WareHouse_ID()
		and i.qty > 0
		AND (vi.Expiry_Dt BETWEEN @Begin_Dt AND @END_DT)
		AND ((PT.Code LIKE '%' + @SEARCH + '%') OR ( PT.Name LIKE '%' + @SEARCH + '%') ) 
		ORDER BY PT.Product_Type_ID
	END
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_WAREHOUSE_PRODUCT_INVENTORY =====

CREATE PROC [dbo].[SP_VW_WAREHOUSE_PRODUCT_INVENTORY]
(@Product_Package_ID INT = 0)
AS
BEGIN
	SELECT 
		 Invoice_Item_ID = i.invoice_item_id
		,Invoice_No 
		,Expiry_Dt = DBO.FORMAT_DATE(vi.Expiry_Dt,'DDD DD-MMM-yyyy')
		,Batch_No = vi.Part_No
		,Qty_Stock = dbo.FORMAT_QTY(I.qty)
		,UnitCost = DBO.FORMAT_MONEY(I.rate,0)
		,Package = P.Description
		,Description = PT.Code + '  ' + PT.Name
	FROM inventory_batch_display I, Product_Packages pp, Product_Types PT, Packages P, Invoice_Items vi, Invoice v
	WHERE i.product_package_id = pp.Product_Package_ID
	and i.invoice_item_id = vi.Invoice_Item_ID
	and vi.Invoice_ID = v.Invoice_ID
	and pp.Product_Type_ID = PT.Product_Type_ID
	AND pp.Package_ID = P.Package_ID
	AND I.WareHouse_ID = DBO.My_WareHouse_ID()
	AND I.Product_Package_ID = @Product_Package_ID
	and i.qty > 0
	ORDER BY vi.Invoice_ID
END


GO

-- ===== SQL_STORED_PROCEDURE: dbo.SP_VW_WAREHOUSE_PRODUCT_STOCK =====
CREATE PROC [dbo].[SP_VW_WAREHOUSE_PRODUCT_STOCK]
(@SEARCH VARCHAR(50) = '')
AS
BEGIN
	SELECT
		 I.Product_Package_ID
		,Code =PT.Code
		,Name = PT.Name
		,Package = P.Description
		,Qty_Stock = dbo.FORMAT_QTY(i.qty)
	FROM inventory_product_display I, Product_Packages pp, Product_Types PT, Packages P
	WHERE i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = PT.Product_Type_ID
	AND pp.Package_ID = P.Package_ID
	and  I.WareHouse_ID = DBO.My_WareHouse_ID()
	AND ((PT.Code LIKE '%' + @SEARCH + '%') OR ( PT.Name LIKE '%' + @SEARCH + '%') )  
	ORDER BY PT.Product_Type_ID
END

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_WalkInSalesForDrugs =====
create proc sp_WalkInSalesForDrugs
(@begin_date date, @end_date date)
as
begin
	select
		Item = p.Name
		,Qty = sum(i.qty)
		,amt = sum(i.amt) 
	from inventory i, Product_Packages pp, Product_Types pt, products p
	,Product_SubCategory ps, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and pt.Product_ID = p.Product_ID
	and p.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and i.tran_type_id = 9
	and pc.Category_ID = 1
	and i.date between @begin_date and @end_date
	group by p.Name
	union all
	select
		 Item = 'Total'
		,Qty = null
		,amt = sum(i.amt) 
	from inventory i, Product_Packages pp, Product_Types pt, products p
	,Product_SubCategory ps, Product_Category pc
	where i.product_package_id = pp.Product_Package_ID
	and pp.Product_Type_ID = pt.Product_Type_ID
	and pt.Product_ID = p.Product_ID
	and p.SubCategory_ID = ps.SubCategory_ID
	and ps.Category_ID = pc.Category_ID
	and i.tran_type_id = 9
	and pc.Category_ID = 1
	and i.date between @begin_date and @end_date
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_WardAdd =====
CREATE proc sp_WardAdd
(@Name			varchar(300)
,@GenderID		char(1) = 'B'
,@MinAge		int		= 0
,@MaxAge		int		= 0
,@RateServiceID	int		= null
,@Active		bit		= 1
,@AutoCharge	bit		= 0
,@ErrorNumber	int		= 0  out
,@ErrorMessage  sysname = '' out)
as
begin
	select
		 @Name = upper(@Name)
		,@ErrorMessage = 'Success'
		,@ErrorNumber = 0
	
	begin try	
		insert wards(branch_id, name, remarks, Active,GenderID,MinAge,MaxAge,RateServiceID, AutoCharge) 
		values (1, @Name, @Name, @Active,@GenderID,@MinAge,@MaxAge,@RateServiceID,@AutoCharge)
	end try
	begin catch
		select @ErrorNumber = -1, @ErrorMessage = error_message()
		return -1
	end catch
		return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_WardDelete =====

create proc sp_WardDelete
(@WardID		int
,@ErrorNumber	int		= 0  out
,@ErrorMessage  sysname = '' out)
as
begin
	select
		 @ErrorMessage = 'Success'
		,@ErrorNumber = 0
	
	begin try	
		delete wards where ward_id = @WardID
	end try
	begin catch
		select @ErrorNumber = -1, @ErrorMessage = error_message()
		return -1
	end catch
		return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_WardGenderList =====
create proc sp_WardGenderList
as
begin
	select
		 GenderID
		,Description
	from WardGenderTable
	order by GenderID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_WardGetDetails =====
CREATE proc sp_WardGetDetails
(@WardID int)
as
begin
	select
		 WardID = w.ward_id
		,WardName = w.name
		,GenderID = w.GenderID
		,MinAge = w.MinAge
		,MaxAge = w.MaxAge
		,RateServiceID = w.RateServiceID
		,AutoCharge = w.AutoCharge
		,Active = w.Active
	from wards w
	where ward_id = @WardID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_wards_add =====
CREATE proc sp_wards_add
(@name varchar(300), @remarks varchar(500) = '', @error_number int = 0  out, @error_message sysname= '' out)
as
begin
	declare @branch_id int = dbo.my_branch_id()

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		insert into wards(name, branch_id,remarks) values (@name, @branch_id, @remarks)
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_wards_delete =====

create proc sp_wards_delete
(@ward_id int, @error_number int = 0  out, @error_message sysname= '' out)
as
begin
	declare @branch_id int = dbo.my_branch_id()

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		delete from wards where ward_id = @ward_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_wards_update =====

CREATE proc sp_wards_update
(@ward_id int, @name varchar(300), @remarks varchar(500) = '', @error_number int = 0  out, @error_message sysname= '' out)
as
begin
	declare @branch_id int = dbo.my_branch_id()

	select @error_number = 0, @error_message = 'Successful !!'

	begin try
		update wards set name = @name, remarks = @remarks where ward_id = @ward_id
	end try
	begin catch
		select @error_number = error_number(), @error_message = error_message()
	end catch

	return @error_number

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_wards_view =====

CREATE proc sp_wards_view
(@search varchar(50) = '')
as
begin
	select
		 ward_id = w.ward_id
		,Description = 'Rooms In ' + w.name
		,WardName = w.name
		,Rooms = (select 
					dbo.Format_Qty(count(1))
				  from rooms 
				  where ward_id = w.ward_id)
		,Beds	= (select 
					dbo.Format_Qty(count(1))
				  from rooms rm, beds rb
				  where rm.room_id = rb.room_id
				  and rm.ward_id = w.ward_id)
		,EmptyBeds = (select 
						dbo.Format_Qty(count(1))
					  from rooms rm, beds rb, bed_status bs
					  where rm.room_id = rb.room_id
					  and rb.status_id = bs.status_id
					  and bs.allow_use = 1
					  and rm.ward_id = w.ward_id)
	   ,btnDelete = convert(varchar(50),'Delete')
	from wards w
	where branch_id = dbo.My_Branch_ID()
	and w.name like '%' + @search + '%'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_WardServiceList =====
CREATE proc sp_WardServiceList
as
begin
	select 
		ServiceID =  Service_ID
	   ,Description 
	from Service_List 
	where Category_ID = 15
	and Code not like 'TP%'
	and Description like 'ADM%'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_WardUpdate =====
CREATE proc sp_WardUpdate
(@WardID		int
,@Name			varchar(300)
,@GenderID		char(1) = 'B'
,@MinAge		int		= 0
,@MaxAge		int		= 0
,@RateServiceID	int		= null
,@Active		bit		= 1
,@AutoCharge	bit		= 0
,@ErrorNumber	int		= 0  out
,@ErrorMessage  sysname = '' out)
as
begin
	select
		 @Name = upper(@Name)
		,@ErrorMessage = 'Success'
		,@ErrorNumber = 0
	
	begin try	
		update wards set
			 name	 = @Name
			,remarks = @Name
			,GenderID = @GenderID
			,MinAge	= @MinAge
			,MaxAge = @MaxAge
			,RateServiceID = @RateServiceID
			,Active	 = @Active
			,AutoCharge = @AutoCharge
		where ward_id = @WardID
	end try
	begin catch
		select @ErrorNumber = -1, @ErrorMessage = error_message()
		return -1
	end catch
		return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_WardView =====
CREATE proc sp_WardView
(@Filter nvarchar(50)= '', @Active tinyint = 1)
as
begin
	select
		 NB    = row_number() over (order by w.Ward_id)
		,Name = w.name
		,Gender = G.Description
		,AgeRange = dbo.format#(w.MinAge,'#') + ' - '  + dbo.format#(w.MaxAge,'#') + ' yrs'
		,BedCapacity = dbo.format#(w.BedCapacity,'#')
		,BedOccupied = dbo.format#(w.BedOccupied,'#')
		,BedEmpty = dbo.format#(w.BedEmpty,'#')
		,Admitted = dbo.format#(w.Admitted,'#')
		,Detained = dbo.format#(w.Detained,'#')
		,UnAccomodated = dbo.format#(w.UnAccomodated,'#')
		,BedRates	= convert(sysname,isnull((select Description from Service_List where Service_ID =  w.RateServiceID),'....'))
		,AutoCharge	= w.AutoCharge
		,Active		= w.Active
		,WardID = w.ward_id
	from wards w, WardGenderTable g
	where w.GenderID = g.GenderID
	and w.ward_id != 0
	and	w.Active	 =  (case when @Active = 2 then w.Active else convert(bit, @Active) end)
	and w.name like '%' + @Filter + '%'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_workbench_patient_attendance_demography =====
CREATE proc sp_workbench_patient_attendance_demography
(@attendance_id numeric(30))
as
begin
	select
		  attendance_id	= a.attendance_id
		 ,description   = convert(varchar(300), convert(varchar(20), a.attendance_id) + ' - ' + s.Description)
		 ,Status		= s.Description
		 ,color			= s.color
		 ,FullName		= p.Full_Name + '    (Wt-' + dbo.get_attendance_last_vital_reading(a.attendance_id,1) + ')'
		 ,Age			= dbo.get_age(p.birth_dt, a.start_dt)
		 ,Gender		= p.Gender
		 ,Photo			= p.Photo
		 ,Folder		= p.folder_no
		 ,Mobile		= p.Mobile_No
		 ,Temp			= dbo.get_attendance_last_vital_reading(a.attendance_id,3)
		 ,Weight		= dbo.get_attendance_last_vital_reading(a.attendance_id,1)
		 ,Height		= dbo.get_attendance_last_vital_reading(a.attendance_id,6)
		 ,SPO2			= dbo.get_attendance_last_vital_reading(a.attendance_id,9)
		 ,RBS			= dbo.get_attendance_last_vital_reading(a.attendance_id,10)
		 ,FBS			= dbo.get_attendance_last_vital_reading(a.attendance_id,11)
		 ,BMI			= dbo.get_attendance_last_bmi_reading(a.attendance_id)
		 ,VisitDate		= dbo.format$(a.start_dt,'dd/MMM/yy')
		 ,BP			= dbo.get_attendance_last_bp(a.attendance_id)
		 ,Alert			= dbo.fn_get_patient_alert(p.patient_id)
		 ,ClearingNotes = t.Description + isnull(': ' + a.ClearingNotes,'')
		 ,ClearingColor = c.Description
		 ,ClearingBlink = t.Blink
		 ,Balance = p.Balance
		 ,Mode  = convert(varchar(50), pm.Shortname)
		 ,OPDIPD = d.Code
	from attendance a, attendance_status s
	,vw_patient_2 p, ClearingTable t, ColorTable c
	, Billing_Modules m, OPD_IPD d, Payment_Modes pm
	where a.Status_ID = s.Status_ID
	and a.patient_id = p.Patient_ID
	and a.ClearingID = t.ClearingID
	and t.ColorID = c.ColorID
	and a.Billing_Module_ID = m.Billing_Module_ID
	and a.payment_mode_id = pm.Payment_Mode_ID
	and a.OPD_IPD_ID = d.OPD_IPD_ID
	and a.attendance_id = @attendance_id
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_workbench_patient_attendances_view =====

CREATE proc sp_workbench_patient_attendances_view
(@patient_id bigint)
as
begin
	select
		 attendance_id = a.attendance_id
		,Description = convert(varchar(400), 
						convert(varchar(50),a.attendance_id)
						)
	from attendance a, billing_modules bm, attendance_status s, opd_ipd o
	where a.billing_module_id = bm.billing_module_id
	and a.status_id = s.status_id
	and a.opd_ipd_id = o.opd_ipd_id
	and a.patient_id = @patient_id
	order by attendance_id desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_workbench_vitals_bp_view =====
create proc sp_workbench_vitals_bp_view
(@attendance_id bigint)
as
begin
	select 
		 date = dbo.format$(d.value_date, 'dd/MMM hh:mm tt')
		,systolic = vs.value
		,diastolic = vd.value
	from attendance_vital_dates d, attendance_vital_signs vs,attendance_vital_signs vd 
	where vs.date_id = d.date_id
	and vd.date_id = d.date_id
	and d.attendance_id = @attendance_id
	and vs.vital_id = 7
	and vd.vital_id = 8
	order by d.value_date			
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_workbench_vitals_FBS_view =====

create proc sp_workbench_vitals_FBS_view
(@attendance_id bigint)
as
begin
	select
		 --No			= row_number() over(order by vd.Value_date)
		 Date		= dbo.format$(vd.value_date, 'dd/MMM/yy')
		,Time		= dbo.format$(vd.value_date, 'hh:mm tt')
		,Reading	= cast(vs.value as nvarchar(50)) + ' ' + s.Symbol
		,Reader		= vs.created_by
		,EnumValue	= vs.sign_id
	from attendance_vital_signs vs, attendance_vital_dates vd, Vital_Signs s
	where vs.date_id = vd.date_id
	and vs.vital_id = s.Vital_ID
	and vs.vital_id = 11
	and vd.attendance_id = @attendance_id
	order by vd.value_date			
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_workbench_vitals_pulse_view =====
create proc sp_workbench_vitals_pulse_view
(@attendance_id bigint)
as
begin
	select 
		 date = dbo.format$(vd.value_date, 'dd/MMM hh:mm tt')
		,value = vs.value
	from attendance_vital_signs vs, attendance_vital_dates vd 
	where vs.date_id = vd.date_id
	and vd.attendance_id = @attendance_id
	and vs.vital_id = 4
	order by vd.value_date			
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_workbench_vitals_RBS_view =====

create proc sp_workbench_vitals_RBS_view
(@attendance_id bigint)
as
begin
	select 
		 --No			= row_number() over(order by vd.Value_date)
		 Date		= dbo.format$(vd.value_date, 'dd/MMM/yy')
		,Time		= dbo.format$(vd.value_date, 'hh:mm tt')
		,Reading	= cast(vs.value as nvarchar(50)) + ' ' + s.Symbol
		,Reader		= vs.created_by
		,EnumValue	= vs.sign_id
	from attendance_vital_signs vs, attendance_vital_dates vd, Vital_Signs s
	where vs.date_id = vd.date_id
	and vs.vital_id = s.Vital_ID
	and vs.vital_id = 10
	and vd.attendance_id = @attendance_id
	order by vd.value_date			
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_workbench_vitals_respiration_view =====
create proc sp_workbench_vitals_respiration_view
(@attendance_id bigint)
as
begin
	select 
		 date = dbo.format$(vd.value_date, 'dd/MMM hh:mm tt')
		,value = vs.value
	from attendance_vital_signs vs, attendance_vital_dates vd 
	where vs.date_id = vd.date_id
	and vd.attendance_id = @attendance_id
	and vs.vital_id = 5
	order by vd.value_date			
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_workbench_vitals_SPO2_view =====

create proc sp_workbench_vitals_SPO2_view
(@attendance_id bigint)
as
begin
	select
		 --No			= row_number() over(order by vd.Value_date)
		 Date		= dbo.format$(vd.value_date, 'dd/MMM/yy')
		,Time		= dbo.format$(vd.value_date, 'hh:mm tt')
		,Reading	= cast(vs.value as nvarchar(50)) + ' ' + s.Symbol
		,Reader		= vs.created_by
		,EnumValue	= vs.sign_id
	from attendance_vital_signs vs, attendance_vital_dates vd, Vital_Signs s
	where vs.date_id = vd.date_id
	and vs.vital_id = s.Vital_ID
	and vs.vital_id = 9
	and vd.attendance_id = @attendance_id
	order by vd.value_date			
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_workbench_vitals_temperature_view =====

create proc sp_workbench_vitals_temperature_view
(@attendance_id bigint)
as
begin
	select 
		 date = dbo.format$(vd.value_date, 'dd/MMM hh:mm tt')
		,value 
	from attendance_vital_signs vs, attendance_vital_dates vd 
	where vs.date_id = vd.date_id
	and vd.attendance_id = @attendance_id
	and vs.vital_id = 3
	order by vd.value_date			
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sp_workbench_wards_list =====
CREATE proc sp_workbench_wards_list
as
begin
	select 
		 ward_id	 = null
		,description = convert(varchar(300), '< Not Admitted >')
	union all
	select 
		 ward_id	 = w.ward_id
		,description = convert(varchar(300), w.name + ' / ' + b.Name)
	from wards w, facility_branches b
	where w.branch_id = b.branch_id
	order by description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_AddAttendanceODQ =====

create proc sproc_AddAttendanceODQ
(
	 @AttendanceID	bigint
	,@OdqDate		date
	,@Question		nvarchar(512)
	,@Answer		nvarchar(64)
	,@EnumValue		bigint	out
	,@ErrorNumber	int		out
	,@ErrorMessage	sysname out
)
as 
begin
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	
	begin try
		insert  AttendanceODQTable(AttendanceID,OdqDate,Question,Answer)
		values(@AttendanceID,@OdqDate,@Question,@Answer)
		
		select @EnumValue = scope_identity()
	end try
	begin catch
		select @ErrorMessage =  error_message(), @ErrorNumber = error_number(), @EnumValue = 0
		return 1
	end catch
	
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_AuditCardsNotReady =====
create proc sproc_AuditCardsNotReady
as
begin
	select * from Patient_Cards
	where Start_Dt >  CONVERT(date, Create_Dt)
	and Payment_Mode_ID = 2
	and Create_by != 'SA'
	order by Create_by, Create_Dt desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ClearAttendance =====
create proc sproc_ClearAttendance
(@AttendanceID bigint, @Action nvarchar(50), @Notes varchar(8000) =  null
,@ErrorNumber int = 0 out, @ErrorMessage sysname = '' out)
as
begin
	declare @CurrentClearingID int, @ClearingID int, @StatusID smallint, @RoleID smallint

	select 
		 @CurrentClearingID = ClearingID
		,@ErrorNumber = 0
		,@ErrorMessage = 'Success'
		,@StatusID = Status_ID
	from Attendance where Attendance_ID = @AttendanceID

	select
		@RoleID = r.RoleID
	from UserRolesTable r, User_Defaults u
	where r.RoleID = u.RoleID
	and u.SysUser_Name = system_user

	set @RoleID = isnull(@RoleID, -1)

	if(@RoleID = -1)
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'User/Role Does not Exist !!'
		return 1
	end

	if(@StatusID != 2)
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'Status of Attendance is not Pending, Action Failed !!'
		return 1
	end

	if(@Action = 'Clear')
	begin

		if(@RoleID != 1)
		begin
			select @ErrorNumber = -1, @ErrorMessage = 'Only Clearing Officers are Permitted !!, Quitting Action...'
			return 1
		end

		if(@CurrentClearingID = 1)
		begin
			select @ErrorNumber = -1, @ErrorMessage = 'Attendance Is Already Cleared !!, Quitting Action...'
			return 1
		end

		select @ClearingID = 1, @Notes = 'Cleared'
	end

	if(@Action = 'RequestCorrection')
	begin
		if(@RoleID != 1)
		begin
			select @ErrorNumber = -1, @ErrorMessage = 'Only Clearing Officers are Permitted !!, Quitting Action...'
			return 1
		end

		select @ClearingID = 2
	end


	if(@Action = 'SubmitForClearing')
	begin
		if(@RoleID = 1)
		begin
			select @ErrorNumber = -1, @ErrorMessage = 'Clearing Officers are not Permitted !!, Quitting Action...'
			return 1
		end
		select @ClearingID = 3
	end

		update Attendance set
			 ClearingID = @ClearingID
			,ClearingNotes = @Notes
			,ClearedBy = system_user
			,ClearedOn = getdate()
		where Attendance_ID = @AttendanceID

		insert AttendanceClearingLog(AttendanceID,ClearingID,ClearingNotes) values
		(@AttendanceID,@ClearingID,@Notes)
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ClearDupFolder =====
create proc sproc_ClearDupFolder(@Mask varchar(15))
as
begin
	declare 
		 @PatientID int			= 0
		,@FolderNo	varchar(15)
		,@Flag		int			= 1
		
		select 
			@Flag = count(1)
		from Patients
		where Folder_No = @Mask
		
		if(@Flag = 0)
		begin	
			return 0	
		end
		
		set @FolderNo = dbo.GenAutoDupFolderNo()
		
		select
			@PatientID = Patient_ID
		from Patients
		where Folder_No = @Mask
		
		update Patients set
			Folder_No = @FolderNo
		where Patient_ID = @PatientID
				
		return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_CollectionProcess =====
CREATE proc sproc_CollectionProcess
(@CashPostingID numeric(38)
,@Posted		bit			  = 0  out
,@ErrorNumber	int			  = 0  out
,@ErrorMessage	nvarchar(512) = '' out)
as
begin
	declare 
		 @TranTypeID		int	= 102
		,@TransID			numeric(38)
		,@DebitAccountID	bigint
		,@CreditAccountID	bigint
		,@UserAccountID		bigint
		,@CashAccountID		bigint
		,@PaymentRefund		nvarchar(512)
		,@Amount			decimal(20,6)
		,@ReferenceNo		nvarchar(64)

	select @ErrorNumber = 0, @ErrorMessage = 'Success', @Posted = 0

	select
		 @PaymentRefund = case when s.PostingTypeID = 1 then 'Payment' else 'Refund' end
		,@Amount = case when s.PostingTypeID = 1 then i.AmountPaid else i.RefundPaid end
	from CashPostingSessionItemTable i, CashPostingSessionTable s
	where i.SessionID = s.SessionID
	and i.CashPostingID = @CashPostingID

	set @PaymentRefund = isnull(@PaymentRefund,'')
	
	if(@PaymentRefund = '')
	begin
		select @ErrorNumber = -1, @ErrorMessage = 'Invalid Payment Refund'
		return -1
	end

	select 
		@CashAccountID = AccountID
	from CollectionUserMappingTable
	where UserName = 'DefaultCash'

	set @CashAccountID = isnull(@CashAccountID,0)

	if(@CashAccountID = 0)
	begin
		select @ErrorNumber = -2, @ErrorMessage = 'Invalid DefaultCash Account'
		return -1
	end
		
	select 
		 @UserAccountID = u.AccountID
		,@ReferenceNo = convert(nvarchar(64),ReceiptID)
	from CashPostingTable c, CollectionUserMappingTable u
	where c.PostingUser = u.UserName
	and c.CashPostingID = @CashPostingID

	set @UserAccountID = isnull(@UserAccountID,0)

	if(@UserAccountID = 0)
	begin
		select @ErrorNumber = -3, @ErrorMessage = 'Invalid User Posting Account'
		return -1
	end
	
	if(@PaymentRefund = 'Payment')
	begin
		select @DebitAccountID = @CashAccountID, @CreditAccountID = @UserAccountID
	end
	
	if(@PaymentRefund = 'Refund')
	begin
		select @DebitAccountID = @UserAccountID, @CreditAccountID = @CashAccountID
	end
	
	exec collectionsdb..sproc_AddAccountTrans 
		 @TranTypeID	= @TranTypeID
		,@ReferenceNo	= @ReferenceNo
		,@TransID		= @TransID		out
		,@ErrorNumber	= @ErrorNumber	out
		,@ErrorMessage	= @ErrorMessage out
		
	if(@ErrorNumber != 0)
	begin
		select @ErrorNumber = -4
		return -1
	end
	
	begin try	
		insert collectionsdb..AccountDoubleEntryTable(TransID,Amount,DebitAccountID,DebitNarration,CreditAccountID,CreditNarration,LineGuid,ReferenceNo)
		select
			 TransID			= @TransID
			,Amount				= @Amount
			,DebitAccountID		= @DebitAccountID
			,DebitNarration		= c.Narration
			,CreditAccountID	= @CreditAccountID
			,CreditNarration	= c.Narration
			,LineGuid			= c.Guid
			,ReferenceNo		= @ReferenceNo
		 from CashPostingTable c
		 where c.CashPostingID = @CashPostingID
	end try
	begin catch
		select @ErrorNumber = -5, @ErrorMessage = error_message()
		return -1
	end catch
	
	exec collectionsdb..sproc_ApproveAccountTrans @TransID, @ErrorNumber out, @ErrorMessage out
	
	if(@ErrorNumber != 0)
	begin
		select @ErrorNumber = -6
		return -1
	end
	
	set @Posted = 1
	return 0
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_CollectionProcessAll =====
create proc sproc_CollectionProcessAll
(@ErrorNumber	int			  = 0  out
,@ErrorMessage	nvarchar(512) = '' out)
as
begin
	declare @CashPostingID numeric(38), @Count int, @Posted bit
	
	insert CollectionEntryTable(CashPostingID)
	select CashPostingID from CashPostingTable
	where ReceiptID is not null
	and CashPostingID not in (select CashPostingID from CollectionEntryTable)
	
	select @Count = count(1) from CollectionEntryTable where Processed = 0
	
	while @Count != 0
	begin
		select top 1
			@CashPostingID = CashPostingID
		from CollectionEntryTable where Processed = 0
		
		exec sproc_CollectionProcess @CashPostingID, @Posted out, @ErrorNumber out, @ErrorMessage out
		
		update CollectionEntryTable set 
			 Processed = 1
			,Posted = @Posted
			,ErrorNumber = @ErrorNumber
			,ErrorMessage = @ErrorMessage
		where CashPostingID = @CashPostingID
		
		select @Count = count(1) from CollectionEntryTable where Processed = 0
	end
	
	return 0
	
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_DeleteAttendanceODQ =====

create proc sproc_DeleteAttendanceODQ
(
	 @EnumValue		bigint
	,@ErrorNumber	int		out
	,@ErrorMessage	sysname out
)
as 
begin
	select @ErrorNumber = 0, @ErrorMessage = 'Success'
	
	begin try
		delete from AttendanceODQTable where EnumValue = @EnumValue
	end try
	begin catch
		select @ErrorMessage =  error_message(), @ErrorNumber = error_number(), @EnumValue = 0
		return 1
	end catch
	
	return 0
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ListEpisodes =====
CREATE proc sproc_ListEpisodes
(@ID bigint, @Criteria char(1))
as
begin
	if(@Criteria = 'P')
	begin
		select
			 AttendanceID = a.Attendance_ID
			,Description = convert(nvarchar(256), convert(varchar(50),a.Attendance_ID)  + '    ' +  dbo.format$(Start_Dt,'dd-MMM-yy')  + '    ' + t.sp_code)
		from Attendance a, Attendance_Types t
		where a.Attendance_Type_ID = t.Attendance_Type_ID
		and a.Patient_ID = @ID
		order by a.Attendance_ID desc
	end

	if(@Criteria = 'A')
	begin
		select
			 AttendanceID = a.Attendance_ID
			,Description = convert(nvarchar(256), convert(varchar(50),a.Attendance_ID)  + '    ' +  dbo.format$(Start_Dt,'dd-MMM-yy')  + '    ' + t.sp_code)
		from Attendance a, Attendance_Types t
		where a.Attendance_Type_ID = t.Attendance_Type_ID
		and a.Attendance_ID = @ID
		order by a.Attendance_ID desc
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ListLocations =====
create proc sproc_ListLocations
as
begin
	select 
		 ID = location_id
		,Description = dbo.ProperCase(description)
	from locations
	where len(rtrim(ltrim(Description))) > 1
	order by description asc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ListMyClearingAction =====
CREATE proc sproc_ListMyClearingAction
as
begin
	declare @RoleID smallint = 0

	select
		@RoleID = d.RoleID
	from User_Defaults d
	where SysUser_Name = system_user

	if(@RoleID  = 1)
	begin
		select
		*
		from ClearingActionTable
		where ActionID in (1,2)
		order by ActionName desc
	end

	if(@RoleID  != 1)
	begin
		select
		*
		from ClearingActionTable
		where ActionID in (3)
	end
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ListOdqAnswers =====

create proc sproc_ListOdqAnswers
as
begin
	select 
		Answer 
	from OdqAnswersTable 
	order by 1
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ListOdqQuestions =====

create proc sproc_ListOdqQuestions
as
begin
	select 
		Question 
	from OdqQuestionsTable 
	order by 1
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ListPhysicalExamResult =====

create proc sproc_ListPhysicalExamResult
as
begin
	select 
		Result 
	from PhysicalExamResultTable 
	order by Result
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ListPhysicalExamTest =====

create proc sproc_ListPhysicalExamTest
as
begin
	select 
		Test 
	from PhysicalExamTestTable 
	order by Test
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ListUserRoles =====
create proc sproc_ListUserRoles
as
begin
	select
		RoleID,Description
	from UserRolesTable
	order by Description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.Sproc_ManageResultTemplates =====
create proc Sproc_ManageResultTemplates
(@ServiceID int)
as
begin
	select * from service_result_templates
	 where service_id = @ServiceID
	order by SortOrder
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ReceiptEntityView =====
CREATE proc sproc_ReceiptEntityView
(@ReceiptID numeric(38))
as
begin
	select 
		 CompanyName	= b.Name
		,Address		= b.Address
		,Phone1			= b.Phone_1
		,Phone2			= b.Phone_2
		,Fax			= convert(nvarchar(50), '')
		,ReceiptNo		= convert(nvarchar(16), a.ReceiptID)
		,ReceiptDate	= dbo.FnFormat$(a.Payment_Dt ,'dd-MMM-yyyy')
		,ReceiptTime	= dbo.FnFormat$(a.Time ,'hh:mm tt')
		,CustomerName	= case when a.PatientID = 0 then 'Name: ' + a.CustomerName else  p.Full_Name + ' (Folder#: ' + p.Folder_No + ')' end
		,CustomerAddress = convert(nvarchar(256),'')
		,CustomerCity	 = convert(nvarchar(256),'')
		,CustomerState	 = convert(nvarchar(256),'')
		,FolderNo		= p.Folder_No
		,AmountDue		= case when a.PatientID = 0 then '0.00' else  convert(nvarchar(50), p.Balance) end
		,AmountPayed	= dbo.FnFormat#(abs(a.amt),'GHS #.##')
		,AmountPayedInWords	 = dbo.Amount_To_Words(ABS(A.AMT)) + ' Only'
		,Cashier			= a.Create_By + '   ' + dbo.FnFormat$(a.Create_Dt,'dd-MMM-yyyy hh:mm tt')
		,Details		= convert(varchar(500),'')
	from dbo.PatientPayView a, VW_Patient_1 p, Facility_Branches b
	where a.PatientID = p.Patient_ID
	and a.Branch_ID = b.Branch_ID
	and a.ReceiptID = @ReceiptID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ReceiptItemsView =====

CREATE proc sproc_ReceiptItemsView
(@ReceiptID numeric(38))
as
begin

	declare @Display table
	(
		 ID				int identity primary key
		,NB				nvarchar(16) null
		,Description	nvarchar(1000) null
		,Qty			nvarchar(50) null
		,UnitPrice		nvarchar(50) null
		,LineTotal		nvarchar(50) null
		,ReceiptNo		nvarchar(16) not null
	)

	insert @Display(NB,Description,Qty,UnitPrice,LineTotal,ReceiptNo)
	select 
		 NB				= row_number() over(order by r.Description)
		,Description	= r.Description
		,Qty			= dbo.FnFormat#(0,'#')
		,UnitPrice		= dbo.FnFormat#(0,'#.##')
		,LineTotal		= dbo.FnFormat#(r.amt,'#.##')
		,ReceiptNo		= convert(nvarchar(16), r.receipt_id)
	from patient_pmt_history_details r
	where r.receipt_id = @ReceiptID
	order by r.Description

	insert @Display(NB,ReceiptNo)
		select
			 NB =''
			,ReceiptNo		= convert(nvarchar(16), @ReceiptID)

	insert @Display(NB,Description,Qty,UnitPrice,LineTotal,ReceiptNo)
	select 
		 NB				= ''
		,Description	= 'Total Payment Made'
		,Qty			= ''
		,UnitPrice		= ''
		,LineTotal		= dbo.FnFormat#(Amt,'#.##')
		,ReceiptNo		= convert(nvarchar(16), r.Receipt_ID)
	from Patient_Pmt_History r
	where r.Receipt_ID = @ReceiptID
	
	insert @Display(NB,Description,Qty,UnitPrice,LineTotal,ReceiptNo)
	select 
		 NB				= ''
		,Description	= 'Balance Remaining'
		,Qty			= ''
		,UnitPrice		= ''
		--,LineTotal		= dbo.FnFormat#(a.Balance,'#.##')
		,LineTotal		= convert(nvarchar(50), case when a.PatientID = 0 then 0 else a.Balance end)
		,ReceiptNo		= convert(nvarchar(16), r.Receipt_ID)
	from Patient_Pmt_History r,PatientAccountTable a
	where r.Patient_ID = a.PatientID
	and r.Receipt_ID = @ReceiptID
		
	select
		 ID
		,NB
		,Description
		,Qty
		,UnitPrice
		,LineTotal
		,ReceiptNo
	from @Display
	order by ID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_UpdateBalances =====
create proc sproc_UpdateBalances
as
begin

	declare @Counter bigint = 1

	truncate table PatientBalanceTable

	insert PatientBalanceTable(PatientID)
	select Patient_ID from Patients

	delete PatientBalanceTable where PatientID = 0

	while @Counter != 0
	begin
		declare @data table(PatientID int primary key, Balance decimal(20,2) not null)
		insert @data(PatientID,Balance)
		select top 1000
			 PatientID = b.PatientID
			,Balance = p.Balance
		from Patients p, PatientBalanceTable b
		where p.Patient_ID = b.PatientID
		and b.Processed = 0

		update PatientBalanceTable 
			set Balance = d.Balance
			,Processed = 1
		from PatientBalanceTable b, @data d
		where b.PatientID = d.PatientID

		select @Counter = count(1) from PatientBalanceTable where Processed = 0
	end

	update PatientBalanceTable set Balance = 0 where Balance > -1 and Balance <> 0 and Balance < 1

	update Patients set
		Balance2 = b.Balance
	from Patients p, PatientBalanceTable b
	where p.Patient_ID = b.PatientID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_UpdateDefaultRoleID =====

create proc sproc_UpdateDefaultRoleID
(@username		sysname
,@RoleID		smallint
,@error_number	int = 0		 out
,@error_message sysname = '' out)
as
begin
	select @error_message = '', @error_number = 0

	begin try
		update user_defaults set
			RoleID = @RoleID
		where SysUser_Name = @username
	end try
	begin catch
		select 
			 @error_number = error_number()
			,@error_message = error_message()
	end catch

	return @error_number
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ViewAttendanceClearingLog =====
create proc sproc_ViewAttendanceClearingLog
(@AttendanceID bigint)
as
begin
	select
		 LogID = l.LogID
		,LogUser = l.LogUser
		,LogDate = dbo.format$(l.LogDate,'dd-MMM-yy hh:mm tt')
		,Notes = c.Description + isnull(': ' + l.ClearingNotes,'')
	from AttendanceClearingLog l, ClearingTable c
	where l.ClearingID = c.ClearingID
	and l.AttendanceID = @AttendanceID
	order by l.LogID desc
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ViewAttendanceComplains =====

CREATE proc sproc_ViewAttendanceComplains
(@AttendanceID bigint)
as
begin
	declare @Description varchar(8000)
	
	select
		@Description = coalesce(@Description + char(13) + char(10), '') + dbo.format$(a.created_on,'dd-MM-yy hh:mm tt') + '  ' + dbo.ProperCase(s.description)
	from attendance_symptoms a, symptoms s
	where a.symptom_id = s.symptom_id
	and a.attendance_id = @AttendanceID
	
	select Description = @Description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ViewAttendanceComplains2 =====
create proc sproc_ViewAttendanceComplains2
(@AttendanceID bigint)
as
begin
	declare @Description varchar(8000), @CategoryID smallint = 6
	
	select
		 NoteID
		,Notes
		,AttendanceID
		,CategoryID
	from MedicalNotesTable
	where AttendanceID = @AttendanceID
	and CategoryID = @CategoryID
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ViewAttendanceODQ =====

/*
alter proc sproc_ViewAttendanceODQ
(@AttendanceID bigint)
as
begin
	select
		Description = 
		convert(varchar(8000),
		replace(stuff((select ';' + dbo.ProperCase(a.Question + ' --- ' + a.Answer)
	from AttendanceODQTable a
	where a.AttendanceID = @AttendanceID
	for xml path('')),1,1,''),';',char(13) + char(10))
	)
end
go
*/


create proc sproc_ViewAttendanceODQ
(@AttendanceID bigint)
as
begin
	declare @Description varchar(8000)
	select
		@Description = coalesce(@Description + char(13) + char(10), '') + dbo.ProperCase(a.Question + ' -> ' + a.Answer)
	from AttendanceODQTable a
	where a.AttendanceID = @AttendanceID
	
	select Description = @Description

end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ViewAttendancePhysicalExam =====

create proc sproc_ViewAttendancePhysicalExam
(@AttendanceID bigint)
as
begin
	declare @Description varchar(8000)
	select
		@Description = coalesce(@Description + char(13) + char(10), '') + (a.Test + ' - ' + a.Result)
	from AttendancePhysicalExamTable a
	where a.AttendanceID = @AttendanceID

	select Description = @Description
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ViewClearingItems =====

CREATE proc sproc_ViewClearingItems
(@ClearingID int, @Search varchar(125) = '')
as
begin
	select
		 AttendanceID = a.Attendance_ID
		,StartDate = dbo.format$(a.Start_Dt,'dd-MMM-yy')
		,FolderNo = p.Folder_No
		,FullName = p.First_Name + isnull(' ' + p.Middle_Name,'') + ' ' + p.Last_Name
		,Gender = g.Description
		,Age = dbo.get_age(p.Birth_Dt, a.Start_Dt)
		,Code = t.sp_code
		,ModeOfPay = b.Name
		,Status = s.Description
	from attendance a, Attendance_Types t, Gender g
	,Patients p, Attendance_Status s, Billing_Modules b
	where a.Attendance_Type_ID = t.Attendance_Type_ID
	and a.Patient_ID = p.Patient_ID
	and p.Gender_ID = g.Gender_ID
	and a.Status_ID = s.Status_ID
	and a.Billing_Module_ID = b.Billing_Module_ID
	and a.ClearingID = @ClearingID
	and a.Billing_Module_ID = 2
	and p.Folder_No like '%' + @Search + '%'
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ViewClearingSummary =====
CREATE proc sproc_ViewClearingSummary
as
begin
	--declare @data table(ID int primary key, Description nvarchar(512) not null)
	declare @data table(ID int identity primary key, Uncleared nvarchar(256) null, ReqCorrect nvarchar(256) null, AwaitClear nvarchar(256) null, ShowAlert bit not null default(0))


	insert @data(Uncleared)
	select
		Description = 'Claims Uncleared  ( ' +  dbo.format#(count(1),'#') + ' )'
	from Attendance
	where ClearingID = 0

	update @data set 
		ReqCorrect = (
						select
							Description = 'Claims Requiring Correction   ( ' +  dbo.format#(count(1),'#') + ' )'
						from Attendance
						where ClearingID = 2 
					)

		,AwaitClear = (
						select
							Description = 'Claims Corrected, Awaiting Clearing  ( ' +  dbo.format#(count(1),'#') + ' )'
						from Attendance
						where ClearingID = 3
					)

		,ShowAlert = (
						select convert(bit,count(1)) from Attendance where ClearingID != 1
					)

		select * from @data
end

GO

-- ===== SQL_STORED_PROCEDURE: dbo.sproc_ViewMedicines =====
create proc sproc_ViewMedicines
as
begin
	SELECT Medicine, UnitPrice AS [Unit Cost], Code
	FROM [Medicines List]
	order by Medicine
end

GO

-- ===== SQL_STORED_PROCEDURE: mch.sp_AddBooking =====

/*
select YesOrNo,Description from mch.YesOrNoTable
select NormalOrAbnormal,Description from mch.NormalOrAbnormalTable
select Gender_ID,Description from Gender
select * from mch.BookingStatusTable order by 1 asc
select Description from mch.fnGetSupportingList('PlaceOfDelivery') where EnumValue > 0 order by EnumValue
select EnumValue,Description from mch.fnGetSupportingList('HIVResult') order by 1
select * from mch.SupportingTypeTable where name like '%Result%'
delete from mch.BookingTable
*/


create proc mch.sp_AddBooking
(@PatientID int)
as
begin
	declare @Success bit = 0 , @Message sysname = 'Success', @BookingID bigint, @Count int = 0

	if exists(select 1 from mch.BookingTable where PatientID = @PatientID and BookingStatus = 0)
	begin
		select @Success = 0, @Message = 'An Open Booking Already Exist'
		return -1
	end

	begin try
		insert mch.BookingTable(PatientID,MothersName,DateOfBirth)
		select
			PatientID,MothersName = Name ,DateOfBirth = BirthDate
		from mch.PatientsView
		where PatientID = @PatientID

		select @BookingID = scope_identity()

		insert mch.CurrentPregnancyTable(BookingID)
		select @BookingID

		insert mch.InvestigationsTable(BookingID, Test)
		select
			 BookingID = @BookingID
			,Test = EnumValue
		from mch.fnGetSupportingList('InvestigationType')
		where EnumValue > 0
		order by EnumValue

		insert mch.TetanusDiphImmunizeSchedTable(BookingID,TetanusDiphDose)
		select
			 BookingID = @BookingID
			,Test = EnumValue
		from mch.fnGetSupportingList('TetanusDiphtheriaDose')
		where EnumValue > 0
		order by EnumValue

		insert mch.IPTpForMalariaTable(BookingID,IPTp)
		select
			 BookingID = @BookingID
			,IPTp = EnumValue
		from mch.fnGetSupportingList('IPTp')
		where EnumValue > 0
		order by EnumValue

		insert mch.OtherSchedulesTable(BookingID)
		select BookingID = @BookingID

		insert mch.DeliveryOutcomeTable(BookingID)
		select BookingID = @BookingID

		insert mch.MomConditionAtDischargeTable(BookingID)
		select BookingID = @BookingID

		insert mch.PlannedDatesForPNCTable(BookingID,PlannedDateType)
		select
			 BookingID = @BookingID
			,PlannedDateType = EnumValue
		from mch.fnGetSupportingList('PlannedDateType')
		where EnumValue > 0
		order by EnumValue

		insert mch.BabyConditionAtBirthTable(BookingID)
		select BookingID = @BookingID

		insert mch.DischargeSummaryTable(BookingID)
		select BookingID = @BookingID

		set @Count = 0
		while @Count < 4
		begin
			insert mch.MomInvestigationAfterDeliveryTable(BookingID)
			select BookingID = @BookingID
			set @Count += 1
		end

		set @Count = 0
		while @Count < 2
		begin
			insert mch.MomFamilyPlaningAfterDeliveryTable(BookingID)
			select BookingID = @BookingID
			set @Count += 1
		end

		set @Count = 0
		while @Count < 3
		begin
			insert mch.ChildPostNatalRecordsTable(BookingID)
			select BookingID = @BookingID
			set @Count += 1
		end

		set @Count = 0
		while @Count < 3
		begin
			insert mch.HIVExposedBabiesTable(BookingID)
			select BookingID = @BookingID
			set @Count += 1
		end

	end try
	begin catch
		select @Success = 0, @Message = error_message()
	end catch

	select @Success = 1, @Message = 'Success'

	return 0

end

GO
